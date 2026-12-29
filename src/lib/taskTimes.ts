import type { LongTermTask } from "./types";

// A copy starts its own history, even when the source was already completed.
export function newTask<T extends LongTermTask>(task: T, now = new Date().toISOString()): T {
  const { createdAt, updatedAt, completedAt, archivedAt, ...fields } = task;
  return {
    ...fields, createdAt: now,
    ...(task.done && { completedAt: now }),
    ...(task.archived && { archivedAt: now }),
  } as T;
}

export function editTask<T extends LongTermTask>(task: T, patch: Partial<LongTermTask>, now = new Date().toISOString()): T {
  const next = { ...task, ...patch };
  const changed = task.title !== next.title || task.note !== next.note ||
    (task.color || "") !== (next.color || "") ||
    (task.noteImages !== next.noteImages && JSON.stringify(task.noteImages ?? []) !== JSON.stringify(next.noteImages ?? [])) ||
    JSON.stringify(task.reminder) !== JSON.stringify(next.reminder);
  if (changed) next.updatedAt = now;
  if (task.done !== next.done) next.completedAt = next.done ? now : undefined;
  if (!!task.archived !== !!next.archived) next.archivedAt = next.archived ? now : undefined;
  return next;
}
