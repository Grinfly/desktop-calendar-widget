import { toDateKey } from "../lib/dates";
import { useTaskDraft } from "../hooks/useTaskDraft";
import { useEffect, useRef, useState } from "react";

import type { Task, TaskDetailUpdate } from "../lib/types";
import { ConfirmDialog } from "./ConfirmDialog";
import { TaskDetailPanel } from "./TaskDetailPanel";
import { TaskItem } from "./TaskItem";
import { Tooltip } from "./Tooltip";

interface TaskListProps {
  dateKey: string;
  tasks: Task[];
  detailTaskId: string | null;
  onOpenDetail: (taskId: string) => void;
  onCloseDetail: () => void;
  onAdd: (title: string) => void;
  onToggle: (taskId: string) => void;
  onDelete: (taskId: string) => void;
  onRename: (taskId: string, title: string) => void;
  onDetailsChange: (taskId: string, update: TaskDetailUpdate) => void;
  onColorChange: (taskId: string, colorId: string) => void;
  onCopyYesterday: () => void;
  canCopyYesterday: boolean;
  onCopyFromDate: () => void;
}

export function TaskList({
  dateKey,
  tasks,
  detailTaskId,
  onOpenDetail,
  onCloseDetail,
  onAdd,
  onToggle,
  onDelete,
  onRename,
  onDetailsChange,
  onColorChange,
  onCopyYesterday,
  canCopyYesterday,
  onCopyFromDate,
}: TaskListProps) {
  const [input, setInput] = useTaskDraft(dateKey);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const today = dateKey === toDateKey(new Date());
  const pendingTask = tasks.find((task) => task.id === pendingDeleteId);
  const detailTask = tasks.find((task) => task.id === detailTaskId);

  useEffect(() => {
    inputRef.current?.focus();
  }, [dateKey]);

  useEffect(() => {
    setPendingDeleteId(null);
    onCloseDetail();
  }, [dateKey, onCloseDetail]);

  const submit = () => {
    if (!input.trim()) return;
    onAdd(input);
    setInput("");
    inputRef.current?.focus();
  };

  const confirmDelete = () => {
    if (!pendingDeleteId) return;
    onDelete(pendingDeleteId);
    setPendingDeleteId(null);
    if (detailTaskId === pendingDeleteId) {
      onCloseDetail();
    }
  };

  if (detailTask) {
    return (
      <section className="task-list-view">
        <TaskDetailPanel
          key={detailTask.id}
          task={detailTask}
          dateKey={dateKey}
          onRename={(title) => onRename(detailTask.id, title)}
          onDetailsChange={(update) => onDetailsChange(detailTask.id, update)}
        />
      </section>
    );
  }

  return (
    <section className="task-list-view">
      <ul className="task-list">
        {tasks.length === 0 ? (
          <li className="task-empty">{today ? "今天" : "当天"}还没有待办，添加一条吧</li>
        ) : (
          tasks.map((task) => (
            <TaskItem
              key={task.id}
              task={task}
              onToggle={() => onToggle(task.id)}
              onRequestDelete={() => setPendingDeleteId(task.id)}
              onRequestDetail={() => onOpenDetail(task.id)}
              onRename={(title) => onRename(task.id, title)}
              onColorChange={(colorId) => onColorChange(task.id, colorId)}
            />
          ))
        )}
      </ul>

      <div className="task-footer">
        <div className="task-copy-actions">
          <Tooltip
            content={
              canCopyYesterday
                ? "复制前一天的全部待办"
                : "没有待办可复制"
            }
            placement="top"
          >
            <button
              type="button"
              className="task-copy-from"
              onClick={onCopyYesterday}
              disabled={!canCopyYesterday}
            >
              {today ? "复制昨天" : "复制前一天"}
            </button>
          </Tooltip>
          <Tooltip content="从其他日期复制待办" placement="top">
            <button
              type="button"
              className="task-copy-from"
              onClick={onCopyFromDate}
            >
              从某天复制
            </button>
          </Tooltip>
        </div>
        <div className="task-add-row">
          <input
            key={dateKey}
            ref={inputRef}
            className="task-add-input"
            value={input}
            placeholder="添加待办..."
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
              if (event.key === "Enter") submit();
            }}
          />
          <Tooltip content="添加待办" placement="top">
            <button type="button" className="task-add-button" onClick={submit}>
              <span className="task-add-icon" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>

      {pendingTask && (
        <ConfirmDialog
          target={pendingTask.title}
          onConfirm={confirmDelete}
          onCancel={() => setPendingDeleteId(null)}
        />
      )}
    </section>
  );
}
