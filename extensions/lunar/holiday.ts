import type { DayAtmosphere, ExtensionAPI, ExtensionEnvironment } from "../../src/extensions/types";
import css from "./holiday.css?inline";
import sceneChongyang from "./holiday/scene-chongyang.webp";
import sceneDuanwu from "./holiday/scene-duanwu.webp";
import sceneEve from "./holiday/scene-eve.webp";
import sceneGuoqing from "./holiday/scene-guoqing.webp";
import sceneMidautumn from "./holiday/scene-midautumn.webp";
import sceneQingming from "./holiday/scene-qingming.webp";
import sceneQixi from "./holiday/scene-qixi.webp";
import sceneSpring from "./holiday/scene-spring.webp";
import sceneYuandan from "./holiday/scene-yuandan.webp";
import sceneYuanxiao from "./holiday/scene-yuanxiao.webp";

const SCENES: Record<DayAtmosphere, string> = {
  eveSnow: sceneEve,
  springFu: sceneSpring,
  yuanxiaoSpark: sceneYuanxiao,
  qingmingRain: sceneQingming,
  duanwuLeaf: sceneDuanwu,
  qixiStars: sceneQixi,
  midautumnMoon: sceneMidautumn,
  chongyangPetal: sceneChongyang,
  yuandanConfetti: sceneYuandan,
  guoqingRibbon: sceneGuoqing,
};

export function mountHoliday(api: ExtensionAPI, container: HTMLElement) {
  const style = document.createElement("style");
  style.textContent = css;
  const scene = document.createElement("div");
  scene.className = "holiday-fx";
  const image = document.createElement("img");
  image.alt = "";
  image.className = "holiday-fx-scene";
  scene.append(image);
  const refresh = ({ atmosphere }: ExtensionEnvironment) => {
    if (!atmosphere) return container.replaceChildren();
    image.src = SCENES[atmosphere];
    container.replaceChildren(style, scene);
  };
  refresh(api.ui.getEnvironment());
  return api.events.on("environment:changed", refresh);
}
