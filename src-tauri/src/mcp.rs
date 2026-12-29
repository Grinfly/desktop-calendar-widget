//! The desktop owns the pipe. Each --mcp process relays one client's stdio.
use std::{
    collections::HashMap,
    io::{self, BufRead, Write},
    os::windows::{ffi::OsStringExt, io::AsRawHandle},
    sync::{
        atomic::{AtomicU32, Ordering},
        Arc, Mutex,
    },
};
use tauri::{ipc::Channel, State, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, WriteHalf},
    net::windows::named_pipe::{ClientOptions, NamedPipeServer, ServerOptions},
    task::JoinHandle,
};
use windows_sys::Win32::{
    Foundation::CloseHandle,
    System::{
        Pipes::{GetNamedPipeClientProcessId, GetNamedPipeServerProcessId},
        RemoteDesktop::ProcessIdToSessionId,
        Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};

fn session(pid: u32) -> io::Result<u32> {
    let mut id = 0;
    if unsafe { ProcessIdToSessionId(pid, &mut id) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(id)
}

fn address() -> io::Result<String> {
    Ok(format!(
        r"\\.\pipe\CanDo.MCP.{}",
        session(std::process::id())?
    ))
}

// Reject remote connections and unrelated pipe owners before exchanging data.
fn verify_peer(pipe: &impl AsRawHandle, server: bool) -> io::Result<()> {
    let mut pid = 0;
    let mut path = vec![0u16; 32768];
    let mut len = path.len() as u32;
    unsafe {
        let ok = if server {
            GetNamedPipeClientProcessId(pipe.as_raw_handle(), &mut pid)
        } else {
            GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut pid)
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return Err(io::Error::last_os_error());
        }
        let ok = QueryFullProcessImageNameW(process, 0, path.as_mut_ptr(), &mut len);
        CloseHandle(process);
        if ok == 0 {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
    }
    let peer = std::path::PathBuf::from(std::ffi::OsString::from_wide(&path[..len as usize]));
    if session(pid)? != session(std::process::id())? || peer != std::env::current_exe()? {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    Ok(())
}

pub fn stdio() -> io::Result<()> {
    tokio::runtime::Builder::new_current_thread()
        .enable_io()
        .build()?
        .block_on(async {
            let pipe = ClientOptions::new().open(address()?).map_err(|e| {
                io::Error::new(
                    e.kind(),
                    format!("请启动同一路径的 CanDo 并启用 MCP 插件 ({e})"),
                )
            })?;
            verify_peer(&pipe, false)?;
            let (reader, mut writer) = tokio::io::split(pipe);
            let (tx, mut rx) = tokio::sync::mpsc::channel::<String>(16);
            std::thread::spawn(move || {
                for line in io::stdin().lock().lines().map_while(Result::ok) {
                    if tx.blocking_send(line).is_err() {
                        break;
                    }
                }
            });
            tokio::spawn(async move {
                while let Some(line) = rx.recv().await {
                    if writer.write_all(line.as_bytes()).await.is_err()
                        || writer.write_all(b"\n").await.is_err()
                    {
                        break;
                    }
                }
                // stdin closed by the MCP client. No GUI or other work in this process.
                std::process::exit(0);
            });
            let mut lines = BufReader::new(reader).lines();
            while let Some(line) = lines.next_line().await? {
                let mut out = io::stdout().lock();
                writeln!(out, "{line}")?;
                out.flush()?;
            }
            Ok(())
        })
}

type Writer = Arc<tokio::sync::Mutex<WriteHalf<NamedPipeServer>>>;
type Clients = Arc<Mutex<HashMap<u32, (Writer, JoinHandle<()>)>>>;
static NEXT: AtomicU32 = AtomicU32::new(1);

struct Listener {
    id: u32,
    accept: JoinHandle<()>,
    clients: Clients,
}

impl Drop for Listener {
    fn drop(&mut self) {
        self.accept.abort();
        for (_, (_, task)) in self.clients.lock().unwrap().drain() {
            task.abort();
        }
    }
}

#[derive(Default)]
pub struct Bridge(Mutex<Option<Listener>>);

#[derive(Clone, serde::Serialize)]
pub struct Frame {
    id: u32,
    line: Option<String>,
}

async fn serve(
    pipe: tokio::io::ReadHalf<NamedPipeServer>,
    clients: Clients,
    channel: Channel<Frame>,
    id: u32,
) {
    let mut reader = BufReader::new(pipe);
    loop {
        let mut line = String::new();
        let result = (&mut reader).take(1024 * 1024).read_line(&mut line).await;
        if result.is_err() || !line.ends_with('\n') {
            break;
        }
        if channel
            .send(Frame {
                id,
                line: Some(line),
            })
            .is_err()
        {
            break;
        }
    }
    clients.lock().unwrap().remove(&id);
    let _ = channel.send(Frame { id, line: None });
}

#[tauri::command]
pub async fn mcp_start(
    window: WebviewWindow,
    state: State<'_, Bridge>,
    channel: Channel<Frame>,
) -> Result<(String, u32), String> {
    if window.label() != "main" {
        return Err("仅支持主窗口".into());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = address().map_err(|e| e.to_string())?;
    let mut current = state.0.lock().unwrap();
    current.take();
    let mut options = ServerOptions::new();
    options.reject_remote_clients(true);
    let mut pipe = options
        .first_pipe_instance(true)
        .create(&name)
        .map_err(|e| e.to_string())?;
    options.first_pipe_instance(false);
    let clients = Clients::default();
    let connections = clients.clone();
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let accept = tokio::spawn(async move {
        loop {
            if pipe.connect().await.is_err() {
                break;
            }
            let Ok(next) = options.create(&name) else {
                break;
            };
            let connected = std::mem::replace(&mut pipe, next);
            if verify_peer(&connected, true).is_err() {
                continue;
            }
            let mut list = connections.lock().unwrap();
            if list.len() >= 16 {
                continue;
            }
            let client = NEXT.fetch_add(1, Ordering::Relaxed);
            let (reader, writer) = tokio::io::split(connected);
            let task = tokio::spawn(serve(reader, connections.clone(), channel.clone(), client));
            list.insert(client, (Arc::new(tokio::sync::Mutex::new(writer)), task));
        }
    });
    *current = Some(Listener {
        id,
        accept,
        clients,
    });
    Ok((exe.to_string_lossy().into_owned(), id))
}

#[tauri::command]
pub async fn mcp_send(
    window: WebviewWindow,
    state: State<'_, Bridge>,
    id: u32,
    line: String,
) -> Result<(), String> {
    if window.label() != "main" || line.contains(['\n', '\r']) {
        return Err("无效消息".into());
    }
    let writer = state
        .0
        .lock()
        .unwrap()
        .as_ref()
        .and_then(|s| {
            s.clients
                .lock()
                .unwrap()
                .get(&id)
                .map(|pair| pair.0.clone())
        })
        .ok_or("客户端已断开")?;
    let mut pipe = writer.lock().await;
    pipe.write_all(format!("{line}\n").as_bytes())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn mcp_stop(window: WebviewWindow, state: State<'_, Bridge>, id: u32) {
    let mut listener = state.0.lock().unwrap();
    if window.label() == "main" && listener.as_ref().is_some_and(|s| s.id == id) {
        listener.take();
    }
}
