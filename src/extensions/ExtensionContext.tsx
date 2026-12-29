import { invoke } from "@tauri-apps/api/core";
import { BackgroundContext, photoSampler, useCustomBackground } from "../components/CustomBackground";
import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState,
  type ReactNode,
} from "react";
import type { useTasks } from "../hooks/useTasks";
import { useDesktopBackdrop } from "../hooks/useDesktopBackdrop";
import { toDateKey } from "../lib/dates";
import { useWallpaperTheme } from "../hooks/useWallpaperTheme";
import { applyBackgroundOpacity, setPinMode, applyWallpaperThemeCss, applyWidgetAppearance, readWidgetContrastLayout } from "../lib/windowTheme";
import { diffTasks, listExtensionTasks } from "./taskApi";
import {
  importExtensionModule, installExtension, listExtensions, loadWorkRestDays,
  uninstallExtension, withHostBadges,
} from "./loader";
import { ExtensionRuntime, type ExtensionState, type RegisteredPanel } from "./runtime";
import type { DayBadge, ExtensionManifest, ExtensionTask, WidgetAppearance } from "./types";

interface ExtensionContextValue {
  loaded: boolean;
  manifests: ExtensionManifest[];
  states: ExtensionState[];
  panels: RegisteredPanel[];
  appearance: Readonly<WidgetAppearance> | undefined;
  hasDayBadges: boolean;
  getDaySubLabel: (date: Date) => string | undefined;
  getDayBadge: (date: Date) => DayBadge | undefined;
  mountPanel: (panel: RegisteredPanel, container: HTMLElement) => () => void;
  install: () => Promise<void>;
  uninstall: (id: string) => Promise<void>;
  setEnabled: (id: string, enabled: boolean) => Promise<void>;
  busy: boolean;
  error: string | null;
}

const ExtensionContext = createContext<ExtensionContextValue | null>(null);
const none = () => undefined;
const noMount = () => () => {};

export function ExtensionProvider({ children, tasks }: {
  children: ReactNode;
  tasks: ReturnType<typeof useTasks>;
}) {
  const host = useRef(tasks);
  host.current = tasks;
  const [runtime, setRuntime] = useState<ExtensionRuntime | null>(null);
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  const [loaded, setLoaded] = useState(false);
  const [hostDays, setHostDays] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);
  const previousTasks = useRef<ExtensionTask[] | null>(null);

  useEffect(() => {
    if (!tasks.loaded) return;
    let active = true;
    const instance = new ExtensionRuntime({
      listTasks: (dateKey) => listExtensionTasks(host.current.snapshot(), dateKey),
      flush: () => host.current.flush(),
      readSettings: () => host.current.snapshot().settings,
      writeSettings: async (patch) => {
        if (patch.pinMode) await setPinMode(patch.pinMode);
        host.current.updateSettings(patch);
        if (patch.backgroundOpacity !== undefined) await applyBackgroundOpacity(patch.backgroundOpacity);
        await host.current.flush();
      },
      writeTask: (command) => host.current.extensionCommand(command),
      getLegacyTextColor: () => host.current.data.settings.textColor,
    }, localStorage, importExtensionModule, () => { if (active) refresh(); });
    setRuntime(instance);
    setLoaded(false);
    void (async () => {
      try {
        const manifests = await listExtensions();
        if (active) await instance.start(manifests);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (active) setLoaded(true);
      }
    })();
    let lastDate = toDateKey(new Date());
    const tick = () => {
      const dateKey = toDateKey(new Date());
      if (dateKey !== lastDate) {
        lastDate = dateKey;
        instance.emit("date:changed", { dateKey });
      }
      refresh();
    };
    const visibility = () => {
      instance.emit("visibility:changed", { visible: document.visibilityState === "visible" });
      tick();
    };
    // 兼容已发布的旧版世界事件扩展。
    window.addEventListener("world-event-change", tick);
    document.addEventListener("visibilitychange", visibility);
    const interval = window.setInterval(tick, 10_000);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("world-event-change", tick);
      document.removeEventListener("visibilitychange", visibility);
      instance.dispose();
    };
  }, [tasks.loaded]);

  useEffect(() => {
    if (!tasks.loaded) return;
    const next = listExtensionTasks(tasks.data);
    const previous = previousTasks.current;
    previousTasks.current = next;
    if (!previous || !runtime) return;
    const changes = diffTasks(previous, next);
    if (!changes.length) return;
    runtime.emit("tasks:changed", { changes });
    for (const change of changes) {
      if (change.type === "updated" && !change.before?.task.done && change.after?.task.done) {
        runtime.emit("task:completed", change.after);
      }
    }
  }, [tasks.loaded, tasks.data.tasks, tasks.data.longTermTasks, runtime]);

  const runOperation = useCallback(async (action: () => Promise<void>) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { operation.current = false; setBusy(false); }
  }, []);

  const install = useCallback(() => runOperation(async () => {
    const installed = await installExtension();
    if (installed) {
      await host.current.flush();
      runtime?.dispose();
      window.location.reload();
    }
  }), [runtime, runOperation]);

  const uninstall = useCallback((id: string) => runOperation(async () => {
    await host.current.flush();
    await uninstallExtension(id);
    runtime?.dispose();
    window.location.reload();
  }), [runtime, runOperation]);

  const setEnabled = useCallback((id: string, enabled: boolean) => runOperation(async () => {
    const state = runtime?.states.find((item) => item.manifest.id === id);
    if (!state || !runtime) return;
    const legacy = state.manifest.apiVersion === undefined;
    if (legacy) await host.current.flush();
    await runtime.setEnabled(id, enabled, !legacy);
    // 旧扩展可能直接创建全局计时器，只能通过重载确保彻底停止。
    if (legacy) { runtime.dispose(); window.location.reload(); }
  }), [runtime, runOperation]);

  const value = useMemo<ExtensionContextValue>(() => {
    const states = runtime?.states ?? [];
    return {
      loaded,
      manifests: states.map((state) => state.manifest),
      states,
      panels: runtime?.panels ?? [],
      appearance: runtime?.appearance,
      hasDayBadges: runtime?.hasDayBadges ?? false,
      getDaySubLabel: runtime?.getDaySubLabel ?? none,
      getDayBadge: withHostBadges(hostDays, runtime?.getDayBadge ?? none),
      mountPanel: runtime ? (panel, container) => runtime.mountPanel(panel, container) : noMount,
      install, uninstall, setEnabled, busy, error,
    };
  }, [runtime, revision, loaded, hostDays, install, uninstall, setEnabled, busy, error]);

  const badgesVisible = tasks.data.settings.showWorkRestBadges ?? true;
  useEffect(() => {
    runtime?.emit("calendar:badges", { visible: badgesVisible });
  }, [runtime, badgesVisible]);

  const today = toDateKey(new Date());
  useEffect(() => {
    if (!value.hasDayBadges || !badgesVisible) return;
    let active = true;
    const show = (days: Record<string, string>) => {
      if (active && Object.keys(days).length) setHostDays(days);
    };
    void invoke<Record<string, string>>("cached_work_rest_days")
      .then(show).catch(() => {})
      .then(() => { if (active) return loadWorkRestDays().then(show); })
      .catch(() => {});
    return () => { active = false; };
  }, [today, value.hasDayBadges, badgesVisible]);

  const atmosphere = runtime?.getDayAtmosphere(new Date());
  const event = runtime?.getWorldEvent();
  useEffect(() => {
    runtime?.emit("environment:changed", { atmosphere, event });
  }, [runtime, atmosphere, event]);
  useEffect(() => {
    runtime?.emit("settings:changed", {});
  }, [runtime, tasks.data.settings]);

  const background = useCustomBackground(tasks);
  const backgroundOpacity = tasks.data.settings.backgroundOpacity ?? 100;
  const followWallpaper = tasks.data.settings.followWallpaper ?? true;
  const followWallpaperText = tasks.data.settings.followWallpaperText ?? false;
  const defaultContrast = value.loaded && (backgroundOpacity <= 50 || !!background.src) && !value.appearance
    && !value.states.some(({ manifest, status }) => manifest.capabilities?.includes("ui:appearance") && status === "active");
  const autoContrast = defaultContrast || value.appearance?.autoContrast === true;
  const transparentContrast = tasks.loaded && autoContrast && backgroundOpacity < 100;
  const wallpaper = useWallpaperTheme(tasks.loaded && (followWallpaper || transparentContrast));
  const backdrop = useDesktopBackdrop(transparentContrast);

  useLayoutEffect(() => {
    applyWallpaperThemeCss(followWallpaper ? wallpaper : null, followWallpaperText);
  }, [wallpaper, followWallpaper, followWallpaperText]);

  useLayoutEffect(() => {
    const sample = photoSampler();
    const apply = () => {
      const photo = autoContrast && background.src && backgroundOpacity === 100 ? sample() : null;
      applyWidgetAppearance(value.appearance, backgroundOpacity, wallpaper,
        photo ?? (transparentContrast ? backdrop : null), defaultContrast, !!photo);
    };
    apply();
    if (!autoContrast) return;

    // Loading and compact views replace the card. Keep observing its stable
    // parent so new task rows are styled even if the sampled desktop is static.
    const root = document.getElementById("root");
    if (!root) return;
    let previous = readWidgetContrastLayout();
    const refreshLayout = () => {
      const current = readWidgetContrastLayout();
      if (current.paint === previous.paint && current.headerEnd === previous.headerEnd
        && current.footerStart === previous.footerStart) return;
      previous = current;
      apply();
    };
    const observer = new MutationObserver((records) => {
      if (records.some(record => record.type !== "attributes" || record.attributeName === "class")) apply();
      else refreshLayout();
    });
    const attributes = { attributeFilter: ["style", "class"] };
    observer.observe(document.documentElement, attributes);
    observer.observe(root, { ...attributes, childList: true, characterData: true, subtree: true });
    const resize = new ResizeObserver(apply);
    resize.observe(root);
    let scrollFrame = 0;
    const onScroll = () => {
      if (scrollFrame) return;
      scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; apply(); });
    };
    root.addEventListener("scroll", onScroll, true);
    root.addEventListener("load", apply, true);
    return () => {
      observer.disconnect();
      resize.disconnect();
      root.removeEventListener("load", apply, true);
      root.removeEventListener("scroll", onScroll, true);
      if (scrollFrame) cancelAnimationFrame(scrollFrame);
    };
  }, [value.appearance, backgroundOpacity, wallpaper, followWallpaper, backdrop, autoContrast, defaultContrast,
    background.src, background.strength, transparentContrast]);

  useEffect(() => () => applyWidgetAppearance(undefined), []);

  return (
    <BackgroundContext.Provider value={background}>
      <ExtensionContext.Provider value={value}>{children}</ExtensionContext.Provider>
    </BackgroundContext.Provider>
  );
}

export function useExtensions(): ExtensionContextValue {
  const value = useContext(ExtensionContext);
  if (!value) throw new Error("useExtensions must be used within ExtensionProvider");
  return value;
}
