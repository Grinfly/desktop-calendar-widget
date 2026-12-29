import type { ExtensionState } from "./runtime";
import type { ExtensionManifest } from "./types";

const groups = [
  ["calendar", "日历增强"],
  ["appearance", "个性化"],
  ["automation", "AI 与自动化"],
] as const;

// 已安装的旧包可能没有 category。新扩展由清单自行声明。
const legacy = new Map<string, ExtensionManifest["category"]>([
  ["lunar", "calendar"], ["typography", "appearance"],
  ["world-invasion", "appearance"], ["mcp", "automation"],
]);

function categoryOf(manifest: ExtensionManifest) {
  if (groups.some(([key]) => key === manifest.category)) return manifest.category;
  return legacy.get(manifest.id) ?? (manifest.capabilities?.includes("tasks:write") ? "automation" : "calendar");
}

export function upgradeHint(manifest: ExtensionManifest) {
  if (manifest.capabilities?.includes("ui:layers")) return;
  if (manifest.id === "world-invasion") return "请安装新版物理世界入侵以恢复城市设置和天气特效。";
  if (manifest.id === "lunar") return "请安装新版农历以管理班休和节日背景。";
}

export function groupExtensions(states: ExtensionState[]) {
  return groups.map(([category, title]) => ({
    category, title, items: states.filter(({ manifest }) => categoryOf(manifest) === category),
  })).filter(group => group.items.length);
}
