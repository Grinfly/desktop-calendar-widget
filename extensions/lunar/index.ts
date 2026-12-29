import { HolidayUtil, Solar } from "lunar-javascript";
import type { DayAtmosphere, ExtensionAPI } from "../../src/extensions/types";
import { mountHoliday } from "./holiday";

const scenes = new Map<string, DayAtmosphere>([
  ["除夕", "eveSnow"], ["春节", "springFu"], ["元宵节", "yuanxiaoSpark"],
  ["清明", "qingmingRain"], ["端午节", "duanwuLeaf"], ["七夕节", "qixiStars"],
  ["中秋节", "midautumnMoon"], ["重阳节", "chongyangPetal"],
  ["元旦节", "yuandanConfetti"], ["国庆节", "guoqingRibbon"],
]);

let showScenes = false;

export function getDayAtmosphere(date: Date) {
  if (!showScenes) return;
  const solar = Solar.fromYmd(date.getFullYear(), date.getMonth() + 1, date.getDate());
  const lunar = solar.getLunar();
  for (const name of [lunar.getJieQi(), ...lunar.getFestivals(), ...solar.getFestivals()]) {
    const scene = scenes.get(name);
    if (scene) return scene;
  }
}

export function init(api: ExtensionAPI) {
  showScenes = api.storage.get("scenes") === true;
  api.ui.registerPanel({
    id: "holiday", slot: "background", title: "节日背景",
    mount: container => mountHoliday(api, container),
  });
  api.ui.registerPanel({
    id: "calendar", slot: "settings", title: "日历显示",
    mount(container) {
      const error = document.createElement("div");
      error.className = "settings-error";
      error.role = "alert";
      function toggle(text: string, read: () => boolean, write: (value: boolean) => void | Promise<void>) {
        const label = document.createElement("label");
        label.className = "settings-toggle";
        const input = document.createElement("input");
        input.type = "checkbox";
        const sync = () => { input.checked = read(); };
        sync();
        input.onchange = async () => {
          error.textContent = "";
          input.disabled = true;
          try { await write(input.checked); }
          catch (cause) { error.textContent = String(cause); }
          finally {
            input.disabled = false;
            if (!api.signal.aborted) sync();
          }
        };
        label.append(input, text);
        container.append(label);
        return sync;
      }
      const sync = toggle("显示班休", api.calendar.badgesVisible, api.calendar.setBadgesVisible);
      toggle("节日背景", () => showScenes, value => {
        api.storage.set("scenes", value);
        showScenes = value;
        api.invalidate();
      });
      container.append(error);
      return api.events.on("calendar:badges", sync);
    },
  });
}

const FESTIVAL_SHORT_NAMES: Record<string, string> = {
  元旦节: "元旦",
  国庆节: "国庆",
  劳动节: "劳动",
  端午节: "端午",
  七夕节: "七夕",
  重阳节: "重阳",
  元宵节: "元宵",
  清明节: "清明",
  情人节: "情人节",
};

function formatLunarMonth(month: string): string {
  if (month === "正") return "正月";
  if (month === "冬") return "冬月";
  if (month === "腊") return "腊月";
  return `${month}月`;
}

function shortenFestival(name: string): string {
  return FESTIVAL_SHORT_NAMES[name] ?? name;
}

function pickFestival(names: string[]): string | undefined {
  const first = names.find(Boolean);
  return first ? shortenFestival(first) : undefined;
}

/** 右上角角标：法定放假「休」、调休上班「班」 */
export function getDayBadge(date: Date): "work" | "rest" | undefined {
  const holiday = HolidayUtil.getHoliday(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
  );
  if (!holiday) return undefined;
  return holiday.isWork() ? "work" : "rest";
}

/** 日期下方副标题：节气/节日优先，否则农历月日 */
export function getDaySubLabel(date: Date): string {
  const solar = Solar.fromYmd(
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
  );
  const lunar = solar.getLunar();

  const jieQi = lunar.getJieQi();
  if (jieQi) return jieQi;

  const festival = pickFestival([
    ...solar.getFestivals(),
    ...lunar.getFestivals(),
  ]);
  if (festival) return festival;

  const fu = lunar.getFu();
  if (fu && fu.getIndex() === 1) return fu.toString();

  if (lunar.getDay() === 1) {
    return formatLunarMonth(lunar.getMonthInChinese());
  }

  return lunar.getDayInChinese();
}
