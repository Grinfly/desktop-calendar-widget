import type { Update } from "@tauri-apps/plugin-updater";

// Metadata alone can explain a missing legacy manifest, never authorize installation.
export function releaseStatus(current: string, tag: string, hasManifest: boolean) {
  const version = tag.replace(/^v/, "");
  if (!/^\d+\.\d+\.\d+$/.test(version)) return "无法识别 GitHub 正式版本号。";
  const local = current.split(".").map(Number);
  const published = version.split(".").map(Number);
  const difference = published.findIndex((part, i) => part !== local[i]);
  if (difference < 0) return "已是最新版本";
  if (published[difference] < local[difference]) return "本机版本高于 GitHub 正式版 v" + version;
  return hasManifest
    ? "发现 v" + version + "，无法读取更新清单，请稍后重试。"
    : "发现 v" + version + "，发布者尚未提供签名更新清单。";
}

export type Progress = { label: string; percent?: number };

export async function installRelease(
  offer: Pick<Update, "download" | "install">,
  flush: () => Promise<void>,
  progress: (state: Progress) => void,
) {
  let received = 0;
  let total = 0;
  progress({ label: "正在连接 GitHub…" });
  try {
    await offer.download(event => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      if (event.event === "Finished") {
        progress({ label: "正在验证签名…", percent: 100 });
      } else if (event.event === "Progress") {
        received += event.data.chunkLength;
        const percent = total ? Math.min(100, Math.floor(received * 100 / total)) : undefined;
        progress({ percent, label: percent === undefined
          ? "已下载 " + (received / 1048576).toFixed(2) + " MB" : "正在下载 " + percent + "%" });
      }
    }, { timeout: 180000 });
  } catch (cause) {
    console.warn(cause);
    throw new Error("下载或签名验证失败，未安装更新。");
  }
  try {
    await flush();
  } catch {
    throw new Error("待办保存失败，已停止更新。");
  }
  progress({ label: "正在安装并重启…", percent: 100 });
  try {
    await offer.install({ restartAfterInstall: true });
  } catch {
    throw new Error("无法启动安装程序，请重试。");
  }
}
