//! Run after building a release. Exercises the real updater without installing it.
use std::{
    fs,
    io::{Read, Write},
    net::TcpListener,
    thread,
    time::Duration,
};
use tauri_plugin_updater::UpdaterExt;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut context = tauri::generate_context!();
    let version = env!("CARGO_PKG_VERSION");
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join(format!("../release-artifacts/v{version}"));
    let mut manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(dir.join("latest.json"))?)?;
    let package = fs::read(dir.join(format!("CanDo_{version}_x64-setup.exe")))?;
    assert_eq!(manifest["version"], version);
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let base = format!("http://{}", listener.local_addr()?);
    let platform = &mut manifest["platforms"]["windows-x86_64"];
    assert_eq!(platform["url"], format!("https://github.com/Grinfly/desktop-calendar-widget/releases/download/v{version}/CanDo_{version}_x64-setup.exe"));
    platform["url"] = format!("{base}/setup.exe").into();
    let json = serde_json::to_vec(&manifest)?;
    // Only the test process talks to localhost. Keep the real embedded public key.
    context.package_info_mut().version = "0.0.1".parse()?;
    let config = context.config_mut().plugins.0.get_mut("updater").unwrap();
    config["dangerousInsecureTransportProtocol"] = true.into();
    config["endpoints"] = serde_json::json!([format!("{base}/latest.json")]);
    let server = thread::spawn(move || {
        for (path, bytes) in [("/latest.json", json), ("/setup.exe", package)] {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = [0; 8192];
            let n = stream.read(&mut buf).unwrap();
            assert!(buf[..n].starts_with(format!("GET {path} ").as_bytes()));
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                bytes.len()
            )
            .unwrap();
            stream.write_all(&bytes).unwrap();
        }
    });
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)?;
    let updater = app
        .updater_builder()
        .no_proxy()
        .timeout(Duration::from_secs(15))
        .build()?;
    tauri::async_runtime::block_on(async {
        let update = updater
            .check()
            .await
            .unwrap()
            .expect("expected a new version");
        assert_eq!(update.version, version);
        let mut bytes = update.download(|_, _| {}, || {}).await.unwrap();
        update.verify(&bytes).unwrap();
        bytes[0] ^= 1;
        assert!(update.verify(&bytes).is_err());
    });
    server.join().unwrap();
    println!("Verified {version}: detection, download, signature and tamper rejection.");
    Ok(())
}
