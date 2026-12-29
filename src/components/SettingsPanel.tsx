import { BackgroundSettings } from "./CustomBackground";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ExtensionCatalog } from "./ExtensionCatalog";
import { ExtensionSlot } from "../extensions/ExtensionSlot";
import { useExtensions } from "../extensions/ExtensionContext";
import { exportTaskBackup, importTaskBackup, type TaskBackup } from "../lib/taskBackup";
import { groupExtensions, upgradeHint } from "../extensions/categories";
import type { AppData } from "../lib/types";
import { APP_VERSION } from "../lib/version";
import { ConfirmDialog } from "./ConfirmDialog";
import { StartupSetting } from "./StartupSetting";
import { Tooltip } from "./Tooltip";

interface SettingsPanelProps {
  updateSection?: React.ReactNode;
  clock?: { enabled: boolean; busy: boolean; error: string | null; setEnabled: (enabled: boolean) => Promise<void> };
  smallBean?: { enabled: boolean; busy: boolean; error: string | null; setEnabled: (value: boolean) => Promise<boolean> };
  taskData: Pick<AppData, "tasks" | "longTermTasks">;
  onImportTaskBackup: (backup: TaskBackup) => void;
  backgroundOpacity: number;
  onBackgroundOpacityChange: (value: number) => void;
  followWallpaper: boolean;
  onFollowWallpaperChange: (value: boolean) => void;
  followWallpaperText: boolean;
  onFollowWallpaperTextChange: (value: boolean) => void;
  onClose: () => void;
}

export function SettingsPanel({
  smallBean,
  clock,
  updateSection,
  taskData,
  onImportTaskBackup,
  backgroundOpacity,
  onBackgroundOpacityChange,
  followWallpaper,
  onFollowWallpaperChange,
  followWallpaperText,
  onFollowWallpaperTextChange,
  onClose,
}: SettingsPanelProps) {
  const { manifests, states, install, uninstall, setEnabled, busy, error, appearance } = useExtensions();
  const hasCustomTextColor = appearance?.color != null || appearance?.autoContrast === true;
  const [expandedExtensionId, setExpandedExtensionId] = useState<string | null>(null);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [category, setCategory] = useState("");
  const groups = groupExtensions(states);
  const visibleExtensions = groups.find(group => group.category === category)?.items ?? states;
  const expandedExtension = useRef<HTMLLIElement>(null);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupStatus, setBackupStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [pendingUninstall, setPendingUninstall] = useState<{
    id: string;
    name: string;
  } | null>(null);

  useLayoutEffect(() => {
    if (expandedExtensionId !== null) {
      expandedExtension.current?.scrollIntoView({ block: "start", inline: "nearest" });
    }
  }, [expandedExtensionId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing || event.keyCode === 229) return;
      // The help tooltip handles Escape on document before the editor closes.
      if (document.querySelector(".settings-clock-row button[aria-describedby]")) return;
      if (pendingUninstall) {
        event.stopImmediatePropagation();
        setPendingUninstall(null);
        return;
      }
      const openMenu = document.querySelector<HTMLButtonElement>(
        '.settings-panel .settings-select-trigger[aria-expanded="true"]',
      );
      if (openMenu) {
        event.preventDefault();
        event.stopImmediatePropagation();
        openMenu.click();
        openMenu.focus();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, pendingUninstall]);

  const handleBackup = async (action: "export" | "import") => {
    setBackupBusy(true);
    setBackupStatus(null);
    try {
      if (action === "export") {
        if (await exportTaskBackup(taskData)) setBackupStatus({ text: "待办备份已导出" });
      } else {
        const backup = await importTaskBackup();
        if (backup) {
          onImportTaskBackup(backup);
          setBackupStatus({ text: "导入完成，已跳过重复记录" });
        }
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      setBackupStatus({ text: `${action === "export" ? "导出" : "导入"}失败：${detail}`, error: true });
    } finally {
      setBackupBusy(false);
    }
  };

  return (
    <section className="settings-panel" aria-label="设置">
      <div className="settings-toolbar">
        <h2 className="settings-title">设置</h2>
      </div>

      <div className="settings-section settings-system-options">
        <StartupSetting />
        {clock && <div className="settings-clock-row">
          <label className="settings-toggle">
            <input type="checkbox" checked={clock.enabled} disabled={clock.busy}
              onChange={(event) => void clock.setEnabled(event.target.checked)} />
            替换系统时间日期面板
          </label>
          <Tooltip wrap showOnClick content="开启后当前窗口会隐藏。点击主屏或副屏的任务栏时间查看今日待办，再点一次收起。钉住后，点击外部不会收起。若无法识别时钟，系统面板会保留，你仍可从托盘打开蚕豆。">
            <button type="button" className="settings-ext-info" aria-label="查看替换系统时间日期面板的说明">?</button>
          </Tooltip>
        </div>}
        {clock?.error && <p className="settings-error" role="status">{clock.error}</p>}
      </div>

      {smallBean && (
        <div className="settings-section">
          <label className="settings-toggle">
            <input type="checkbox" checked={smallBean.enabled} disabled={smallBean.busy}
              onChange={(event) => void smallBean.setEnabled(event.target.checked)} />
            小蚕豆模式
          </label>
          <p className="settings-hint">缩成蚕豆图标，点一下打开今天的待办。</p>
          {smallBean.error && <p className="settings-error" role="status">{smallBean.error}</p>}
        </div>
      )}

      <BackgroundSettings opacity={backgroundOpacity} />

      <div className="settings-section">
        <label className="settings-label" htmlFor="background-opacity">
          背景不透明度
        </label>
        <div className="settings-slider-row">
          <input
            id="background-opacity"
            className="settings-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={backgroundOpacity}
            onChange={(event) =>
              onBackgroundOpacityChange(Number(event.target.value))
            }
          />
          <span className="settings-value">{backgroundOpacity}%</span>
        </div>
        <p className="settings-hint">0% 时背景完全透明，文字仍会显示。</p>
        <div className="settings-toggle-row">
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={followWallpaper}
              onChange={(event) => onFollowWallpaperChange(event.target.checked)}
            />
            跟随壁纸配色
          </label>
          <label className="settings-toggle">
            <input
              type="checkbox"
              checked={followWallpaper && followWallpaperText && !hasCustomTextColor}
              disabled={!followWallpaper || hasCustomTextColor}
              onChange={(event) =>
                onFollowWallpaperTextChange(event.target.checked)
              }
            />
            文字颜色也跟随
          </label>
        </div>
      </div>

      <div className="settings-section">
        <div className="settings-section-header">
          <h3 className="settings-label">待办备份</h3>
          <div className="settings-toggle-row">
            <button type="button" className="settings-action-button" disabled={backupBusy}
              onClick={() => void handleBackup("export")}>
              导出…
            </button>
            <button type="button" className="settings-action-button" disabled={backupBusy}
              onClick={() => void handleBackup("import")}>
              导入…
            </button>
          </div>
        </div>
        <p className="settings-hint">备份日历待办和长期待办。导入时保留已有记录。</p>
        {backupStatus && (
          <p className={backupStatus.error ? "settings-error" : "settings-hint"} role="status">
            {backupStatus.text}
          </p>
        )}
      </div>

      <div className="settings-section">
        <div className="settings-section-header settings-ext-toolbar">
          <div className="settings-toggle-row">
            <h3 className="settings-label">扩展</h3>
            {groups.length > 1 && (
              <select className="settings-ext-filter" aria-label="扩展分类" value={category}
                onChange={event => {
                  setCategory(event.target.value);
                  setExpandedExtensionId(null);
                }}>
                <option value="">全部</option>
                {groups.map(group => <option key={group.category} value={group.category}>{group.title}</option>)}
              </select>
            )}
          </div>
          <div className="settings-ext-actions">
            <button type="button" className="settings-action-button" disabled={busy} onClick={() => void install()}>
              本地安装
            </button>
            <button type="button" className="settings-action-button" aria-expanded={catalogOpen}
              aria-controls="extension-catalog" onClick={() => setCatalogOpen(open => !open)}>
              扩展列表
            </button>
          </div>
        </div>
        <div id="extension-catalog" hidden={!catalogOpen}>
          {catalogOpen && <ExtensionCatalog installed={manifests} />}
        </div>
        {manifests.length === 0 ? (
          <p className="settings-hint">
            尚未安装扩展。请选取 .cando-ext 文件安装。
          </p>
        ) : (
          <ul className="settings-ext-list">
            {visibleExtensions.map(({ manifest, status, error: extensionError }) => {
              const expanded = expandedExtensionId === manifest.id;
              const hint = upgradeHint(manifest);
              const detailsId = "settings-extension-" + manifest.id;
              return (
                <li
                  key={manifest.id}
                  ref={expanded ? expandedExtension : null}
                  className={expanded ? "settings-ext-item is-expanded" : "settings-ext-item"}
                >
                  <div className="settings-ext-header">
                    <button
                      type="button"
                      className="settings-ext-trigger"
                      aria-expanded={expanded}
                      aria-controls={detailsId}
                      onClick={() => setExpandedExtensionId((current) => current === manifest.id ? null : manifest.id)}
                    >
                      <span>{manifest.name}</span>
                    </button>
                    {expanded && manifest.description && (
                      <Tooltip content={manifest.description} wrap>
                        <span className="settings-ext-info" role="img" tabIndex={0}>?</span>
                      </Tooltip>
                    )}
                  </div>
                  <div id={detailsId} className="settings-ext-details" hidden={!expanded}>
                    <div className="settings-ext-row">
                      <p className={extensionError ? "settings-error" : "extension-status"} role="status">
                        {extensionError ?? ({ active: "已启用", disabled: "已停用", loading: "加载中…", error: "加载失败", incompatible: "版本不兼容" }[status])}
                      </p>
                      <div className="settings-ext-actions">
                        <button
                          type="button"
                          className="settings-action-button"
                          disabled={busy || status === "incompatible" || status === "loading"}
                          onClick={() => void setEnabled(manifest.id, status !== "active")}
                        >
                          {status === "active" ? "停用" : status === "error" ? "重试" : "启用"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          className="settings-action-button danger"
                          onClick={() =>
                            setPendingUninstall({
                              id: manifest.id,
                              name: manifest.name,
                            })
                          }
                        >
                          卸载
                        </button>
                      </div>
                    </div>
                    {hint && <p className="settings-hint">{hint}</p>}
                    {expanded && <ExtensionSlot slot="settings" extensionId={manifest.id} />}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {error ? <p className="settings-error">{error}</p> : null}
      </div>

      {updateSection || <p className="settings-version">蚕豆 v{APP_VERSION}</p>}

      {pendingUninstall ? (
        <ConfirmDialog
          target={pendingUninstall.name}
          onCancel={() => setPendingUninstall(null)}
          onConfirm={() => {
            const id = pendingUninstall.id;
            setPendingUninstall(null);
            void uninstall(id);
          }}
        />
      ) : null}
    </section>
  );
}
