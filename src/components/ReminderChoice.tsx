import { useId, useLayoutEffect, useRef, useState } from "react";
import { formatMonthTitle, toDateKey } from "../lib/dates";
import { openSettingsMenu } from "../lib/settingsMenu";

interface ChoiceProps<T extends string> {
  label: string;
  options: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
}

export function ReminderChoice<T extends string>({ label, options, value, onChange }: ChoiceProps<T>) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    const button = trigger.current, list = menu.current;
    if (!open || !button || !list) return;
    const release = openSettingsMenu(button, list);
    const scroller = button.closest(".alarm-scroll");
    const dismiss = () => setOpen(false);
    const initialScroll = scroller?.scrollTop;
    const onScroll = () => {
      if (scroller?.scrollTop !== initialScroll) dismiss();
    };
    const outside = (e: Event) => {
      if (e.target instanceof Node && !button.contains(e.target) && !list.contains(e.target)) dismiss();
    };
    const selected = list.querySelector<HTMLElement>('[aria-checked="true"]');
    selected?.focus({ preventScroll: true });
    if (selected) list.scrollTop = selected.offsetTop - (list.clientHeight - selected.offsetHeight) / 2;
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    scroller?.addEventListener("scroll", onScroll);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      scroller?.removeEventListener("scroll", onScroll);
      release();
    };
  }, [open]);

  return <div className="settings-choice alarm-choice" onKeyDown={e => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const items = Array.from(menu.current!.querySelectorAll("button"));
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 :
      (current + (e.key === "ArrowUp" ? -1 : 1) + items.length) % items.length;
    items[next]?.focus();
  }}>
    <button type="button" ref={trigger} className="settings-select-trigger" aria-label={label + "，" + options[value]}
      aria-haspopup="menu" aria-controls={open ? id : undefined} aria-expanded={open}
      onClick={() => setOpen(!open)}>{options[value]}</button>
    {open && <div ref={menu} id={id} role="menu" aria-label={label} popover="manual"
      className="settings-menu-surface alarm-options" data-contrast-surface="">
      {(Object.keys(options) as T[]).map(key =>
        <button type="button" key={key} role="menuitemradio" aria-checked={key === value}
          onClick={() => { onChange(key); close(); }}>{options[key]}</button>)}
    </div>}
  </div>;
}

export function ReminderDate({ at, onChange }: { at: number; onChange: (date: Date) => void }) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(new Date(at));
  const y = month.getFullYear(), m = month.getMonth();
  const today = toDateKey(new Date());
  const selected = toDateKey(new Date(at));
  const first = (new Date(y, m, 1).getDay() + 6) % 7;
  return <>
    <div className="alarm-line"><span>日期</span>
      <div className="settings-choice alarm-choice">
        <button type="button" className="settings-select-trigger" aria-label={"日期，" + selected}
          aria-expanded={open} onClick={() => { setMonth(new Date(at)); setOpen(!open); }}>{selected}</button>
      </div>
    </div>
    {open && <div className="alarm-dates">
      <div className="alarm-line">
        <button aria-label="上个月" disabled={toDateKey(new Date(y,m,0)) < today}
          onClick={() => setMonth(new Date(y,m-1,1))}>‹</button>
        <strong>{formatMonthTitle(month)}</strong>
        <button aria-label="下个月" onClick={() => setMonth(new Date(y,m+1,1))}>›</button>
      </div>
      <div className="alarm-week">
        {Array.from("一二三四五六日", d => <span key={d}>{d}</span>)}
        {Array.from({ length: new Date(y,m+1,0).getDate() }, (_, i) => {
          const d = new Date(y,m,i+1), key = toDateKey(d);
          return <button type="button" key={key} disabled={key < today} aria-label={key}
            style={i === 0 ? { gridColumnStart: first+1 } : undefined} data-contrast-surface={key === selected ? "" : undefined} aria-pressed={key === selected}
            onClick={() => { onChange(d); setOpen(false); }}>{i+1}</button>;
        })}
      </div>
    </div>}
  </>;
}
