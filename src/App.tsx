import { useBackground } from "./components/CustomBackground";
import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";

import {
  getTodayMonth,
  parseDateKey,
  shiftMonth,
  toDateKey,
  toMonthKey,
} from "./lib/dates";
import { recoverAppData } from "./lib/storage";
import { useDateTick } from "./hooks/useDateTick";
import { useTaskbarClock } from "./hooks/useTaskbarClock";
import { useSmallBean } from "./hooks/useSmallBean";
import { useTasks } from "./hooks/useTasks";
import { CalendarGrid } from "./components/CalendarGrid";
import { DatePickerPanel } from "./components/DatePickerPanel";
import { LongTermTaskPanel } from "./components/LongTermTaskPanel";
import { MonthSummaryPanel } from "./components/MonthSummaryPanel";
import { useAppUpdate } from "./components/AppUpdate";
import { SettingsPanel } from "./components/SettingsPanel";
import { TaskList } from "./components/TaskList";
import { ResizeHandles } from "./components/ResizeHandles";
import { SmallBeanButton } from "./components/SmallBeanButton";
import { TitleBar } from "./components/TitleBar";
import { HolidayFx } from "./components/HolidayFx";
import { WorldFx } from "./components/WorldFx";
import { ExtensionSlot } from "./extensions/ExtensionSlot";
import { ExtensionProvider, useExtensions } from "./extensions/ExtensionContext";
import "./styles/global.css";

type PickerMode = "month" | "date" | "copy" | null;

function AppShell({ tasks }: { tasks: ReturnType<typeof useTasks> }) {
  useDateTick();
  const extensions = useExtensions();
  const background = useBackground();
  const smallBean = useSmallBean(tasks.flush);
  const {
    data,
    loaded,
    currentMonth,
    setCurrentMonth,
    view,
    selectDate,
    goToCalendar,
    togglePinMode,
    setBackgroundOpacity,
    setShowWorkRestBadges,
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
    importTaskBackup,
    addLongTermTask,
    toggleLongTermTask,
    toggleLongTermTaskArchive,
    deleteLongTermTask,
    updateLongTermTaskTitle,
    updateLongTermTaskColor,
    updateLongTermTaskDetails,
    scheduleLongTermTaskToDate,
  } = tasks;
  const {
    loaded: extensionsLoaded,
    getDaySubLabel,
    getDayBadge,
    getDayAtmosphere,
    worldEvent,
  } = extensions;

  const dayBadge =
    (data.settings.showWorkRestBadges ?? true) && extensions.hasDayBadges
      ? getDayBadge
      : undefined;

  const updater = useAppUpdate(loaded, tasks.flush);
  const [pickerMode, setPickerMode] = useState<PickerMode>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showMonthSummary, setShowMonthSummary] = useState(false);
  const [showLongTermTasks, setShowLongTermTasks] = useState(false);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const [longTermDetailTaskId, setLongTermDetailTaskId] = useState<string | null>(null);

  const closeDetail = useCallback(() => setDetailTaskId(null), []);
  const closeMonthSummary = useCallback(() => setShowMonthSummary(false), []);
  const openMonthSummary = useCallback(() => {
    setPickerMode(null);
    setShowSettings(false);
    setShowLongTermTasks(false);
    setShowMonthSummary(true);
  }, []);

  const openLongTermTasks = useCallback(() => {
    setShowLongTermTasks((prev) => {
      if (prev) {
        setLongTermDetailTaskId(null);
        return false;
      }
      setPickerMode(null);
      setShowSettings(false);
      setShowMonthSummary(false);
      return true;
    });
  }, []);

  const closeLongTermTasks = useCallback(() => {
    if (longTermDetailTaskId) {
      setLongTermDetailTaskId(null);
      return;
    }
    setShowLongTermTasks(false);
  }, [longTermDetailTaskId]);

  useEffect(() => {
    if (!showSettings) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
        setShowSettings(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showSettings]);

  useEffect(() => {
    if (!showMonthSummary || showSettings || showLongTermTasks || pickerMode !== null) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
        setShowMonthSummary(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showMonthSummary, showSettings, showLongTermTasks, pickerMode]);

  useEffect(() => {
    if (!showLongTermTasks || showSettings || pickerMode !== null) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
        closeLongTermTasks();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showLongTermTasks, showSettings, pickerMode, closeLongTermTasks]);

  useEffect(() => {
    if (view !== "tasks" || pickerMode !== null || showSettings || showLongTermTasks) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing && event.keyCode !== 229) {
        if (detailTaskId) {
          setDetailTaskId(null);
          return;
        }
        goToCalendar();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, pickerMode, showSettings, showLongTermTasks, detailTaskId, goToCalendar]);

  useEffect(() => {
    if (
      view !== "calendar" ||
      showSettings ||
      showMonthSummary ||
      showLongTermTasks ||
      pickerMode !== null
    ) {
      return;
    }

    let locked = false;
    let unlockTimer = 0;
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY === 0 || (event.target instanceof Element && event.target.closest(".extension-slot"))) return;
      event.preventDefault();
      if (locked) return;
      locked = true;
      setCurrentMonth((month) => shiftMonth(month, event.deltaY > 0 ? 1 : -1));
      unlockTimer = window.setTimeout(() => {
        locked = false;
      }, 520);
    };

    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.clearTimeout(unlockTimer);
    };
  }, [view, showSettings, showMonthSummary, showLongTermTasks, pickerMode, setCurrentMonth]);

  const openToday = () => {
    setPickerMode(null);
    setShowSettings(false);
    setShowMonthSummary(false);
    setShowLongTermTasks(false);
    setDetailTaskId(null);
    setLongTermDetailTaskId(null);
    const today = new Date();
    setCurrentMonth(today);
    selectDate(today);
  };

  const openTodayFromBean = async () => {
    if (await smallBean.setCollapsed(false)) openToday();
  };

  const goToTodayMonth = () => {
    setPickerMode(null);
    setShowSettings(false);
    setShowMonthSummary(false);
    setShowLongTermTasks(false);
    setDetailTaskId(null);
    setLongTermDetailTaskId(null);
    setCurrentMonth(getTodayMonth());
    if (view !== "calendar") goToCalendar();
  };

  const openSettings = () => {
    setPickerMode(null);
    setShowLongTermTasks(false);
    setShowSettings(true);
  };

  const openFromTray = async (page?: string) => {
    if (smallBean.collapsed && !(await smallBean.setCollapsed(false))) return;
    if (page === "settings") openSettings();
    else if (page === "month") goToTodayMonth();
    else openToday();
  };

  const trayAction = useRef(openFromTray);
  trayAction.current = openFromTray;
  useEffect(() => {
    if (!loaded) return;
    let active = true;
    const listener = listen<string>("tray-open", event => {
      if (active) void trayAction.current(event.payload);
    });
    return () => {
      active = false;
      void listener.then(remove => remove()).catch(console.error);
    };
  }, [loaded]);

  const clock = useTaskbarClock(
    loaded && smallBean.available,
    data.settings.replaceSystemClock === true,
    enabled => tasks.updateSettings({ replaceSystemClock: enabled }),
    openFromTray,
    smallBean.syncState,
  );

  if (smallBean.collapsed) {
    return <SmallBeanButton disabled={!loaded || !extensionsLoaded || smallBean.busy}
      error={smallBean.error} onOpen={() => void openTodayFromBean()} />;
  }

  if (!loaded || !extensionsLoaded) {
    return (
      <div className="widget-shell loading">
        <div className="widget-card">
          <p>加载中...</p>
        </div>
      </div>
    );
  }

  const pinProps = clock?.enabled
    ? { clockPopup: true, pinMode: clock.pinned ? "floating" as const : "normal" as const, onPinToggle: clock.togglePin }
    : { pinMode: data.settings.pinMode, onPinToggle: togglePinMode };

  const selectedDate = data.settings.selectedDate;
  const selectedTasks = selectedDate ? (data.tasks[selectedDate] ?? []) : [];
  const selectedDateObj = selectedDate ? parseDateKey(selectedDate) : undefined;
  const showTaskView = view === "tasks" && Boolean(selectedDate);
  const yesterdayKey = selectedDate
    ? (() => {
        const yesterday = parseDateKey(selectedDate);
        yesterday.setDate(yesterday.getDate() - 1);
        return toDateKey(yesterday);
      })()
    : null;
  const canCopyYesterday = Boolean(
    yesterdayKey && (data.tasks[yesterdayKey]?.length ?? 0) > 0,
  );

  const closePicker = () => setPickerMode(null);
  const openMonthSummaryFromBar =
    !showSettings && !showLongTermTasks && pickerMode !== "month"
      ? openMonthSummary
      : undefined;
  const closeSettings = () => setShowSettings(false);
  const collapseToBean = !clock?.enabled && smallBean.enabled && !smallBean.busy
    ? () => void smallBean.setCollapsed(true)
    : undefined;

  const mainContent = showSettings ? (
    <SettingsPanel
      smallBean={smallBean.available && !clock?.enabled ? smallBean : undefined}
      clock={clock}
      updateSection={updater.settings}
      taskData={data}
      onImportTaskBackup={importTaskBackup}
      backgroundOpacity={data.settings.backgroundOpacity ?? 100}
      onBackgroundOpacityChange={setBackgroundOpacity}
      showWorkRestBadges={data.settings.showWorkRestBadges ?? true}
      onShowWorkRestBadgesChange={setShowWorkRestBadges}
      followWallpaper={data.settings.followWallpaper ?? true}
      onFollowWallpaperChange={setFollowWallpaper}
      followWallpaperText={data.settings.followWallpaperText ?? false}
      onFollowWallpaperTextChange={setFollowWallpaperText}
      onClose={closeSettings}
    />
  ) : showLongTermTasks ? (
    <LongTermTaskPanel
      tasks={data.longTermTasks ?? []}
      detailTaskId={longTermDetailTaskId}
      onOpenDetail={setLongTermDetailTaskId}
      onCloseDetail={() => setLongTermDetailTaskId(null)}
      onReminder={tasks.setReminder}
      onAdd={addLongTermTask}
      onToggle={toggleLongTermTask}
      onToggleArchive={toggleLongTermTaskArchive}
      onDelete={deleteLongTermTask}
      onRename={updateLongTermTaskTitle}
      onColorChange={updateLongTermTaskColor}
      onDetailsChange={updateLongTermTaskDetails}
      onScheduleToday={(taskId) => {
        const todayKey = toDateKey(new Date());
        scheduleLongTermTaskToDate(taskId, todayKey, false);
      }}
    />
  ) : showTaskView ? (
    pickerMode === "date" || pickerMode === "copy" ? (
      <DatePickerPanel
        mode="date"
        anchorDate={selectedDateObj ?? currentMonth}
        selectedDate={selectedDateObj}
        onSelectMonth={setCurrentMonth}
        onSelectDate={(date) => {
          if (pickerMode === "copy" && selectedDate) {
            copyTasksFromDate(toDateKey(date), selectedDate);
            closePicker();
            return;
          }
          selectDate(date);
        }}
        getDaySubLabel={getDaySubLabel}
        getDayBadge={dayBadge}
        onClose={closePicker}
      />
    ) : (
      <TaskList
        dateKey={selectedDate}
        tasks={selectedTasks}
        detailTaskId={detailTaskId}
        onOpenDetail={setDetailTaskId}
        onCloseDetail={closeDetail}
        onAdd={(title) => addTask(selectedDate, title)}
        onToggle={(taskId) => toggleTask(selectedDate, taskId)}
        onDelete={(taskId) => deleteTask(selectedDate, taskId)}
        onRename={(taskId, title) =>
          updateTaskTitle(selectedDate, taskId, title)
        }
        onDetailsChange={(taskId, update) =>
          updateTaskDetails(selectedDate, taskId, update)
        }
        onColorChange={(taskId, colorId) =>
          updateTaskColor(selectedDate, taskId, colorId)
        }
        onCopyYesterday={() => {
          if (!canCopyYesterday || !yesterdayKey) return;
          copyTasksFromDate(yesterdayKey, selectedDate);
        }}
        canCopyYesterday={canCopyYesterday}
        onCopyFromDate={() => setPickerMode("copy")}
      />
    )
  ) : pickerMode === "month" ? (
    <DatePickerPanel
      mode="month"
      anchorDate={currentMonth}
      onSelectMonth={setCurrentMonth}
      getDaySubLabel={getDaySubLabel}
      getDayBadge={dayBadge}
      onClose={closePicker}
    />
  ) : showMonthSummary ? (
    <MonthSummaryPanel
      key={toMonthKey(currentMonth)}
      month={currentMonth}
      tasks={data.tasks}
      summary={(data.monthSummaries ?? {})[toMonthKey(currentMonth)] ?? ""}
      onSummaryChange={(text) =>
        updateMonthSummary(toMonthKey(currentMonth), text)
      }
    />
  ) : (
    <CalendarGrid
      month={currentMonth}
      getTaskProgressOnDate={getTaskProgressOnDate}
      getDaySubLabel={getDaySubLabel}
      getDayBadge={dayBadge}
      onSelectDate={selectDate}
    />
  );

  return (
    <div className="widget-shell">
      <ResizeHandles />
      <div className="widget-card" style={background?.src ? { background: "transparent" } : undefined}>
        {updater.dialog}
        {background?.src ? (
          <div className="custom-wall" aria-hidden="true">
            <img src={background.src} alt="" draggable={false} style={{ opacity: background.strength / 100 }} />
          </div>
        ) : <HolidayFx kind={getDayAtmosphere(new Date())} />}
        <WorldFx event={worldEvent} active={!showSettings} />
        <div className="widget-body">
        {clock?.pinError && <p className="small-bean-error" role="alert">{clock.pinError}</p>}
        {smallBean.error && !showSettings && <p className="small-bean-error" role="status">{smallBean.error}</p>}
        {showLongTermTasks ? (
          <>
            <TitleBar
              month={currentMonth}
              {...pinProps}
              onOpenSettings={openSettings}
              settingsOpen={showSettings}
              onCollapseToBean={collapseToBean}
              showMonthNav={false}
              onGoToTodayMonth={clock?.enabled ? goToTodayMonth : undefined}
              detailOpen={Boolean(longTermDetailTaskId)}
              longTermTasksOpen={true}
              onOpenLongTermTasks={openLongTermTasks}
              onBack={closeLongTermTasks}
            />
            {mainContent}
          </>
        ) : showTaskView ? (
          <>
            <TitleBar
              month={currentMonth}
              {...pinProps}
              onOpenSettings={openSettings}
              settingsOpen={showSettings}
              onCollapseToBean={collapseToBean}
              showMonthNav={false}
              onGoToTodayMonth={clock?.enabled ? goToTodayMonth : undefined}
              dateKey={selectedDate}
              detailOpen={Boolean(detailTaskId)}
              longTermTasksOpen={false}
              onOpenLongTermTasks={openLongTermTasks}
              onBack={
                showSettings
                  ? closeSettings
                  : pickerMode === "date" || pickerMode === "copy"
                    ? closePicker
                    : detailTaskId
                      ? closeDetail
                      : goToCalendar
              }
              onOpenDatePicker={() => {
                setShowSettings(false);
                setDetailTaskId(null);
                setPickerMode("date");
              }}
            />
            {mainContent}
          </>
        ) : (
          <>
            <TitleBar
              month={currentMonth}
              {...pinProps}
              onOpenSettings={openSettings}
              settingsOpen={showSettings}
              onCollapseToBean={collapseToBean}
              longTermTasksOpen={false}
              onOpenLongTermTasks={openLongTermTasks}
              onBack={
                showSettings
                  ? closeSettings
                  : pickerMode === "month"
                    ? closePicker
                    : showMonthSummary
                      ? closeMonthSummary
                      : undefined
              }
              onOpenPicker={() => {
                setShowSettings(false);
                setPickerMode("month");
              }}
              onDoubleClick={() => {
                if (selectedDate) {
                  setShowMonthSummary(false);
                  selectDate(parseDateKey(selectedDate));
                }
              }}
              onGoToTodayMonth={goToTodayMonth}
              onOpenMonthSummary={openMonthSummaryFromBar}
              monthSummaryOpen={showMonthSummary}
            />
            {mainContent}
          </>
        )}
        {!showSettings && !showLongTermTasks && !showMonthSummary && pickerMode === null && !detailTaskId && (
          <ExtensionSlot slot="dashboard" />
        )}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const tasks = useTasks();
  const [recoveryFailed, setRecoveryFailed] = useState(false);
  if (tasks.loadError) {
    return <section className="storage-warning" role="alert">
      <strong>无法读取待办，已暂停写入</strong>
      <p>可重试读取，或恢复上一版备份。恢复时会另存损坏的文件。</p>
      {recoveryFailed && <p>未能恢复，请检查备份和文件权限。</p>}
      <button onClick={() => window.location.reload()}>重新读取</button>
      <button onClick={() => void recoverAppData().catch(() => setRecoveryFailed(true))}>恢复备份</button>
    </section>;
  }
  return (
    <ExtensionProvider tasks={tasks}>
      <AppShell tasks={tasks} />
      {tasks.saveError && <div className="storage-warning" role="alert">
        保存失败，请勿关闭。
        <button onClick={() => void tasks.flush().catch(console.warn)}>重试保存</button>
      </div>}
    </ExtensionProvider>
  );
}
