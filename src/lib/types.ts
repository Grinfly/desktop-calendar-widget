export interface Task {
  createdAt?: string;
  updatedAt?: string;
  completedAt?: string;
  id: string;
  title: string;
  done: boolean;
  note: string;
  noteImages?: string[];
  color?: string;
}

export type TaskDetailUpdate = (task: Task) => Partial<Pick<Task, "note" | "noteImages">>;

export interface TaskProgress {
  total: number;
  done: number;
}

export interface LongTermTask extends Task {
  archived?: boolean;
  archivedAt?: string;
  reminder?: import("./reminders").Reminder;
}

export interface Position {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export type PinMode = "floating" | "normal" | "desktop";
export type AppView = "calendar" | "tasks";

export interface AppSettings {
  pinMode: PinMode;
  replaceSystemClock?: boolean;
  position: Position;
  size: Size;
  lastView: AppView;
  selectedDate: string;
  backgroundOpacity: number;
  backgroundStrength?: number;
  /** 旧版配色，只在文字外观扩展首次启用时读取。 */
  textColor: string | null;
  showWorkRestBadges: boolean;
  followWallpaper: boolean;
  followWallpaperText: boolean;
}

export interface AppData {
  tasks: Record<string, Task[]>;
  longTermTasks?: LongTermTask[];
  monthSummaries: Record<string, string>;
  settings: AppSettings;
}

export const DEFAULT_SETTINGS: AppSettings = {
  pinMode: "floating",
  replaceSystemClock: false,
  position: { x: 120, y: 80 },
  size: { width: 300, height: 360 },
  lastView: "calendar",
  selectedDate: "",
  backgroundOpacity: 100,
  textColor: null,
  showWorkRestBadges: true,
  followWallpaper: true,
  followWallpaperText: false,
};

export const DEFAULT_APP_DATA: AppData = {
  tasks: {},
  longTermTasks: [],
  monthSummaries: {},
  settings: DEFAULT_SETTINGS,
};
