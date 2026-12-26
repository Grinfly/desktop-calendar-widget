import { useReducer } from "react";

// Keep unsubmitted text in this webview only. Switching panels unmounts
// TaskList, so a single useState would either lose or misattribute a draft.
const drafts = new Map<string, string>();

export function useTaskDraft(key: string) {
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const set = (text: string) => {
    if (text) drafts.set(key, text);
    else drafts.delete(key);
    refresh();
  };
  return [drafts.get(key) ?? "", set] as const;
}
