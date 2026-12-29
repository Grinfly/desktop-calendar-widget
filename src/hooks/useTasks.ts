import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { alarmJob, validReminder, resolveAlarm, type Reminder } from "../lib/reminders";
import { editTask, newTask } from "../lib/taskTimes";
import { applyTaskCommand } from "../extensions/taskApi";
import type { TaskCommand } from "../extensions/types";
import { v4 as uuidv4 } from "uuid";

import { parseDateKey, toDateKey } from "../lib/dates";
import { loadAppData, saveAppData } from "../lib/storage";
import { mergeTaskBackup, type TaskBackup } from "../lib/taskBackup";
import { applyBackgroundOpacity, setPinMode } from "../lib/windowTheme";
import {
  DEFAULT_APP_DATA,
  type AppData,
  type AppSettings,
  type AppView,
  type PinMode,
  type Task,
  type TaskDetailUpdate,
} from "../lib/types";

const SAVE_DEBOUNCE_MS = 300;

export function useTasks() {
  const [data, setData] = useState<AppData>(DEFAULT_APP_DATA);
  const [loaded, setLoaded] = useState(false);
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [view, setView] = useState<AppView>("calendar");
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dataRef = useRef(data);
  const ready = useRef(false);
  const queue = useRef(Promise.resolve());
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const flush = useCallback(async () => {
    if (!ready.current) throw new Error("尚未加载数据");
    let snapshot: AppData;
    do {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
      snapshot = dataRef.current;
      const write = queue.current.then(() => saveAppData(snapshot));
      queue.current = write.catch(() => {});
      try {
        await write;
        setSaveError(false);
      } catch (error) {
        setSaveError(true);
        throw error;
      }
    } while (snapshot !== dataRef.current);
  }, []);

  const updateData = useCallback((updater: (prev: AppData) => AppData) => {
    if (!ready.current) return;
    const next = updater(dataRef.current);
    if (next === dataRef.current) return;
    // Keep an immediate snapshot even when React batches blur and exit together.
    dataRef.current = next;
    setData(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void flush().catch(console.warn), SAVE_DEBOUNCE_MS);
  }, [flush]);

  useEffect(() => {
    let active = true;

    void (async () => {
      const saved = await loadAppData();
      if (!active) return;

      dataRef.current = saved;
      ready.current = true;
      setData(saved);
      const hasSelectedDate = Boolean(saved.settings.selectedDate);
      const restoreTasks =
        saved.settings.lastView === "tasks" && hasSelectedDate;
      setView(restoreTasks ? "tasks" : "calendar");
      // Calendar view should open on today's month; only sync month when
      // resuming a previous task date (which may be in another month).
      if (restoreTasks) {
        setCurrentMonth(parseDateKey(saved.settings.selectedDate));
      }
      void applyBackgroundOpacity(saved.settings.backgroundOpacity ?? 100);
      setLoaded(true);
    })().catch(() => {
      if (active) {
        ready.current = false;
        setLoadError(true);
      }
    });

    return () => {
      active = false;
      ready.current = false;
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    const listener = listen<PinMode>("pin-mode-changed", (event) => {
      if (!active) return;
      const mode = event.payload;
      if (mode !== "floating" && mode !== "normal" && mode !== "desktop") {
        return;
      }
      updateData((prev) => {
        if (prev.settings.pinMode === mode) return prev;
        return {
          ...prev,
          settings: { ...prev.settings, pinMode: mode },
        };
      });
    });

    return () => {
      active = false;
      void listener.then(remove => remove()).catch(console.warn);
    };
  }, [updateData]);

  useEffect(() => {
    let active = true;
    let quitting = false;
    const listener = listen("save-before-quit", async () => {
      if (!active || quitting) return;
      quitting = true;
      try {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (ready.current) await flush();
        await invoke("finish_quit");
      } catch {
        setSaveError(true);
        await invoke("show_save_error").catch(console.warn);
      } finally {
        quitting = false;
      }
    });
    return () => {
      active = false;
      void listener.then(remove => remove()).catch(console.warn);
    };
  }, [flush]);

  const extensionCommand = useCallback((command: TaskCommand) => {
    updateData((prev) => applyTaskCommand(prev, command));
  }, [updateData]);

  const updateSettings = useCallback(
    (patch: Partial<AppSettings>) => {
      updateData((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patch },
      }));
    },
    [updateData],
  );

  const selectDate = useCallback(
    (date: Date) => {
      const key = toDateKey(date);
      updateSettings({ selectedDate: key, lastView: "tasks" });
      setView("tasks");
    },
    [updateSettings],
  );

  const goToCalendar = useCallback(() => {
    updateSettings({ lastView: "calendar" });
    setView("calendar");
  }, [updateSettings]);

  const togglePinMode = useCallback(() => {
    // Title-bar pin only toggles always-on-top vs normal (both draggable).
    // Desktop-stick is a separate tray action.
    const next: PinMode =
      data.settings.pinMode === "floating" ? "normal" : "floating";

    updateSettings({ pinMode: next });
    void setPinMode(next).catch((error) => {
      console.error("切换钉住模式失败", error);
    });
  }, [data.settings.pinMode, updateSettings]);

  const setBackgroundOpacity = useCallback(
    (opacity: number) => {
      const clamped = Math.min(100, Math.max(0, Math.round(opacity)));
      updateSettings({ backgroundOpacity: clamped });
      void applyBackgroundOpacity(clamped);
    },
    [updateSettings],
  );

  const setFollowWallpaper = useCallback(
    (follow: boolean) => {
      updateSettings({ followWallpaper: follow });
    },
    [updateSettings],
  );

  const setFollowWallpaperText = useCallback(
    (follow: boolean) => {
      updateSettings({ followWallpaperText: follow });
    },
    [updateSettings],
  );

  const addTask = useCallback(
    (dateKey: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;

      const task: Task = newTask({
        id: uuidv4(),
        title: trimmed,
        done: false,
        note: "",
      });

      updateData((prev) => ({
        ...prev,
        tasks: {
          ...prev.tasks,
          [dateKey]: [...(prev.tasks[dateKey] ?? []), task],
        },
      }));
    },
    [updateData],
  );

  const toggleTask = useCallback(
    (dateKey: string, taskId: string) => {
      updateData((prev) => ({
        ...prev,
        tasks: {
          ...prev.tasks,
          [dateKey]: (prev.tasks[dateKey] ?? []).map((task) =>
            task.id === taskId ? editTask(task, { done: !task.done }) : task,
          ),
        },
      }));
    },
    [updateData],
  );

  const deleteTask = useCallback(
    (dateKey: string, taskId: string) => {
      updateData((prev) => ({
        ...prev,
        tasks: {
          ...prev.tasks,
          [dateKey]: (prev.tasks[dateKey] ?? []).filter(
            (task) => task.id !== taskId,
          ),
        },
      }));
    },
    [updateData],
  );

  const updateTaskTitle = useCallback(
    (dateKey: string, taskId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;

      updateData((prev) => ({
        ...prev,
        tasks: {
          ...prev.tasks,
          [dateKey]: (prev.tasks[dateKey] ?? []).map((task) =>
            task.id === taskId ? editTask(task, { title: trimmed }) : task,
          ),
        },
      }));
    },
    [updateData],
  );

  const updateTaskColor = useCallback(
    (dateKey: string, taskId: string, colorId: string) => {
      updateData((prev) => ({
        ...prev,
        tasks: {
          ...prev.tasks,
          [dateKey]: (prev.tasks[dateKey] ?? []).map((task) =>
            task.id === taskId ? editTask(task, { color: colorId || undefined }) : task,
          ),
        },
      }));
    },
    [updateData],
  );

  const updateTaskDetails = useCallback(
    (dateKey: string, taskId: string, update: TaskDetailUpdate) => {
      updateData((prev) => ({
        ...prev,
        tasks: {
          ...prev.tasks,
          [dateKey]: (prev.tasks[dateKey] ?? []).map((task) =>
            task.id === taskId ? editTask(task, update(task)) : task,
          ),
        },
      }));
    },
    [updateData],
  );

  const updateMonthSummary = useCallback(
    (monthKey: string, text: string) => {
      updateData((prev) => ({
        ...prev,
        monthSummaries: {
          ...(prev.monthSummaries ?? {}),
          [monthKey]: text,
        },
      }));
    },
    [updateData],
  );

  const copyTasksFromDate = useCallback(
    (fromDateKey: string, toDateKey: string) => {
      if (fromDateKey === toDateKey) return;

      updateData((prev) => {
        const source = prev.tasks[fromDateKey] ?? [];
        if (source.length === 0) return prev;

        const copied: Task[] = source.map((task) => newTask({
          ...task,
          id: uuidv4(),
        }));

        return {
          ...prev,
          tasks: {
            ...prev.tasks,
            [toDateKey]: [...(prev.tasks[toDateKey] ?? []), ...copied],
          },
        };
      });
    },
    [updateData],
  );

  const getTaskProgressOnDate = useCallback(
    (dateKey: string) => {
      const tasks = data.tasks[dateKey];
      if (!tasks?.length) return null;
      const done = tasks.filter((task) => task.done).length;
      return { total: tasks.length, done };
    },
    [data.tasks],
  );

  const subscription = useRef<Promise<() => void> | null>(null);
  const setReminder = useCallback((id: string, reminder?: Reminder) => {
    updateData(prev => ({
      ...prev, longTermTasks: (prev.longTermTasks ?? []).map(task =>
        task.id === id ? editTask(task, { reminder }) : task),
    }));
    void flush().catch(console.warn);
  }, [updateData, flush]);

  useEffect(() => {
    if (!loaded || !("__TAURI_INTERNALS__" in window)) return;
    let active = true;
    const sub = listen<[string, number, string]>("reminder-action", ({payload: [id, at, action]}) => {
      if (!active) return;
      updateData(prev => ({
        ...prev, longTermTasks: (prev.longTermTasks ?? []).map(task =>
          task.id === id ? editTask(task, resolveAlarm(task, at, action, Date.now())) : task),
      }));
      void flush().catch(console.warn);
    });
    subscription.current = sub;
    return () => {
      active = false;
      void sub.then(remove => remove()).catch(console.warn);
    };
  }, [loaded, flush, updateData]);

  useEffect(() => {
    if (!loaded || !subscription.current) return;
    const jobs = (data.longTermTasks ?? []).flatMap(task =>
      !task.done && !task.archived && validReminder(task.reminder) && task.reminder.enabled
        ? [alarmJob(task, task.reminder)] : []);
    let active = true;
    void subscription.current.then(() => {
      if (active) return invoke("sync_reminders", { jobs });
    }).catch(console.warn);
    return () => { active = false; };
  }, [loaded, data.longTermTasks]);

  const addLongTermTask = useCallback(
    (title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;

      const task: Task = newTask({
        id: uuidv4(),
        title: trimmed,
        done: false,
        note: "",
      });

      updateData((prev) => ({
        ...prev,
        longTermTasks: [...(prev.longTermTasks ?? []), task],
      }));
    },
    [updateData],
  );

  const toggleLongTermTask = useCallback(
    (taskId: string) => {
      updateData((prev) => ({
        ...prev,
        longTermTasks: (prev.longTermTasks ?? []).map((task) =>
          task.id === taskId ? editTask(task, { done: !task.done }) : task,
        ),
      }));
    },
    [updateData],
  );

  const deleteLongTermTask = useCallback(
    (taskId: string) => {
      updateData((prev) => ({
        ...prev,
        longTermTasks: (prev.longTermTasks ?? []).filter(
          (task) => task.id !== taskId,
        ),
      }));
    },
    [updateData],
  );

  const toggleLongTermTaskArchive = useCallback(
    (taskId: string) => {
      updateData((prev) => ({
        ...prev,
        longTermTasks: (prev.longTermTasks ?? []).map((task) =>
          task.id === taskId ? editTask(task, { archived: !task.archived }) : task,
        ),
      }));
    },
    [updateData],
  );

  const updateLongTermTaskTitle = useCallback(
    (taskId: string, title: string) => {
      const trimmed = title.trim();
      if (!trimmed) return;

      updateData((prev) => ({
        ...prev,
        longTermTasks: (prev.longTermTasks ?? []).map((task) =>
          task.id === taskId ? editTask(task, { title: trimmed }) : task,
        ),
      }));
    },
    [updateData],
  );

  const updateLongTermTaskColor = useCallback(
    (taskId: string, colorId: string) => {
      updateData((prev) => ({
        ...prev,
        longTermTasks: (prev.longTermTasks ?? []).map((task) =>
          task.id === taskId ? editTask(task, { color: colorId || undefined }) : task,
        ),
      }));
    },
    [updateData],
  );

  const updateLongTermTaskDetails = useCallback(
    (taskId: string, update: TaskDetailUpdate) => {
      updateData((prev) => ({
        ...prev,
        longTermTasks: (prev.longTermTasks ?? []).map((task) =>
          task.id === taskId ? editTask(task, update(task)) : task,
        ),
      }));
    },
    [updateData],
  );

  const scheduleLongTermTaskToDate = useCallback(
    (taskId: string, dateKey: string, removeFromLongTerm = false) => {
      updateData((prev) => {
        const sourceTask = (prev.longTermTasks ?? []).find(
          (task) => task.id === taskId,
        );
        if (!sourceTask || sourceTask.archived) return prev;

        const scheduledTask: Task = newTask({
          id: uuidv4(),
          title: sourceTask.title,
          note: sourceTask.note,
          noteImages: sourceTask.noteImages,
          color: sourceTask.color,
          done: false, // 安排到具体日期时作为待做任务
        });

        const nextTasks = {
          ...prev.tasks,
          [dateKey]: [...(prev.tasks[dateKey] ?? []), scheduledTask],
        };

        const nextLongTerm = removeFromLongTerm
          ? (prev.longTermTasks ?? []).filter((task) => task.id !== taskId)
          : prev.longTermTasks ?? [];

        return {
          ...prev,
          tasks: nextTasks,
          longTermTasks: nextLongTerm,
        };
      });
    },
    [updateData],
  );

  const importTaskBackup = useCallback(
    (backup: TaskBackup) => updateData((prev) => mergeTaskBackup(prev, backup)),
    [updateData],
  );

  return {
    data,
    loadError,
    saveError,
    flush,
    extensionCommand,
    snapshot: () => dataRef.current,
    importTaskBackup,
    loaded,
    currentMonth,
    setCurrentMonth,
    view,
    setView,
    selectDate,
    goToCalendar,
    togglePinMode,
    updateSettings,
    setBackgroundOpacity,
    setFollowWallpaper,
    setFollowWallpaperText,
    addTask,
    toggleTask,
    deleteTask,
    updateTaskTitle,
    updateTaskColor,
    updateTaskDetails,
    copyTasksFromDate,
    getTaskProgressOnDate,
    updateMonthSummary,
    setReminder,
    addLongTermTask,
    toggleLongTermTask,
    toggleLongTermTaskArchive,
    deleteLongTermTask,
    updateLongTermTaskTitle,
    updateLongTermTaskColor,
    updateLongTermTaskDetails,
    scheduleLongTermTaskToDate,
  };
}
