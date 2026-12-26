import { openSettingsMenu } from "../../src/lib/settingsMenu";

// WebView2's native color popup can be a separate process window. Keep all
// pointer presses inside the widget so clock mode doesn't dismiss settings.
export function colorPicker(id: string, save: (value: string) => void) {
  const wrapper = document.createElement("div");
  wrapper.className = "settings-choice";
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.id = id;
  trigger.className = "settings-select-trigger";
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", id + "-picker");
  const chip = document.createElement("span");
  chip.style.cssText = "width:22px;height:16px;border-radius:3px;box-shadow:inset 0 0 0 1px #8886";
  trigger.append(chip);

  const menu = document.createElement("div");
  menu.id = id + "-picker";
  menu.className = "settings-menu-surface";
  menu.setAttribute("popover", "manual");
  menu.setAttribute("data-contrast-surface", "");
  menu.setAttribute("role", "group");
  menu.setAttribute("aria-label", "选择文字颜色");
  menu.style.cssText = "width:222px;padding:9px";
  const presets = document.createElement("div");
  presets.style.cssText = "display:grid;grid-template-columns:repeat(8,1fr);gap:5px;margin-bottom:6px";
  const footer = document.createElement("div");
  footer.style.cssText = "display:flex;align-items:center;gap:6px;margin-top:5px";
  const preview = chip.cloneNode() as HTMLElement;
  const hex = document.createElement("input");
  hex.setAttribute("aria-label", "十六进制颜色");
  hex.placeholder = "#RRGGBB";
  hex.spellcheck = false;
  hex.style.cssText = "font:14px monospace;min-width:0;flex:1;padding:3px;color:inherit;background:transparent;border:1px solid #8888;border-radius:4px";
  const done = document.createElement("button");
  done.type = "button";
  done.className = "settings-action-button";
  done.textContent = "确定";
  done.style.color = "inherit";
  footer.append(preview, hex, done);
  menu.append(presets);
  const channels = ["红", "绿", "蓝"].map((name, i) => {
    const row = document.createElement("label");
    row.style.cssText = "display:flex;align-items:center;gap:8px;font-size:12px";
    const slider = document.createElement("input");
    slider.type = "range";
    slider.max = "255";
    slider.style.cssText = "flex:1;min-width:0;accent-color:" + ["#cf5742", "#369363", "#4883de"][i];
    slider.addEventListener("input", () => {
      edit("#" + channels.map(c => c.valueAsNumber.toString(16).padStart(2, "0")).join(""));
    });
    row.append(name, slider);
    menu.append(row);
    return slider;
  });
  menu.append(footer);
  wrapper.append(trigger, menu);

  let current = "#1c1a17";
  let draft = current;
  function edit(value: string, typing = false) {
    if (!typing) hex.value = value;
    done.disabled = !/^#?[0-9a-f]{6}$/i.test(value);
    hex.setAttribute("aria-invalid", String(done.disabled));
    if (done.disabled) return;
    draft = "#" + value.replace(/^#/, "").toLowerCase();
    preview.style.backgroundColor = draft;
    channels.forEach((slider, i) => {
      slider.value = String(parseInt(draft.slice(i * 2 + 1, i * 2 + 3), 16));
    });
  }
  for (const value of ["#1c1a17", "#ffffff", "#707681", "#ce593d", "#e8ab32", "#32926b", "#3979da", "#9460be"]) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("aria-label", value);
    button.style.cssText = chip.style.cssText + ";width:100%;height:21px;background:" + value;
    button.addEventListener("click", () => edit(value));
    presets.append(button);
  }
  hex.addEventListener("input", () => edit(hex.value.trim(), true));
  hex.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      done.click();
    }
  });
  done.addEventListener("click", () => {
    trigger.click();
    trigger.focus();
    save(draft);
  });
  return {
    wrapper, trigger,
    open() {
      edit(current);
      return openSettingsMenu(trigger, menu);
    },
    render(value: string | null) {
      current = value ?? "#1c1a17";
      chip.style.backgroundColor = current;
      trigger.setAttribute("aria-label", "文字颜色 " + (value ?? "自动"));
    },
  };
}
