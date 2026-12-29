/** @jsxImportSource preact */
import { render } from "preact";
import type { ExtensionAPI, ExtensionEnvironment } from "../../src/extensions/types";
import { CityPicker } from "./CityPicker";
import { WorldFx } from "./WorldFx";
import css from "./world-fx.css?inline";

export function registerWorldPanels(api: ExtensionAPI) {
  for (const slot of ["settings", "overlay"] as const) {
    api.ui.registerPanel({
      id: slot, slot, title: slot === "settings" ? "城市与实况" : "环境特效",
      mount(container) {
        const refresh = ({ event }: ExtensionEnvironment) => {
          render(slot === "settings" ? (
            <>
              <CityPicker />
              <div className="extension-status">当前状态　{event?.label ?? "暂无事件"}</div>
            </>
          ) : event ? (
            <>
              <style>{css}</style>
              <WorldFx event={event} />
            </>
          ) : null, container);
        };
        refresh(api.ui.getEnvironment());
        const off = api.events.on("environment:changed", refresh);
        return () => {
          off();
          render(null, container);
        };
      },
    });
  }
}
