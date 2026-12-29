import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { exampleCatalog, loadCatalog, type CatalogItem } from "../extensions/catalog";
import type { ExtensionManifest } from "../extensions/types";

export function ExtensionCatalog({ installed }: { installed: ExtensionManifest[] }) {
  const panel = useRef<HTMLElement>(null);
  const [items, setItems] = useState<CatalogItem[]>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    let active = true;
    setError("");
    setItems(undefined);
    const request = window.setTimeout(async () => {
      try {
        const result = await loadCatalog(controller.signal);
        if (active) setItems(result);
      } catch (reason) {
        if (!active) return;
        if (controller.signal.aborted) setError("请求超时，请重试。");
        else if (reason instanceof SyntaxError) setError("扩展列表格式不正确。");
        else if (reason instanceof Error && !(reason instanceof TypeError)) setError(reason.message);
        else setError("无法连接扩展服务，请检查网络。");
      } finally {
        window.clearTimeout(timer);
      }
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(request);
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [revision]);

  const loading = !items && !error;
  useLayoutEffect(() => {
    if (!loading) panel.current?.scrollIntoView({ block: "nearest" });
  }, [loading]);

  return (
    <section ref={panel} className="extension-catalog" aria-label="扩展列表" aria-busy={loading}>
      <div className="settings-section-header">
        <strong>{exampleCatalog ? "示例数据" : "线上扩展"}{items && " · " + items.length}</strong>
        <button type="button" className="settings-action-button" disabled={loading}
          onClick={() => setRevision(n => n + 1)}>{error ? "重试" : "刷新"}</button>
      </div>
      {loading && <p className="settings-hint" role="status">正在加载扩展列表…</p>}
      {error && <p className="settings-error" role="alert">{error}</p>}
      {items?.length === 0 && <p className="settings-hint" role="status">暂无可用扩展</p>}
      {items?.map(item => {
        const local = installed.find(entry => entry.id === item.id);
        return (
          <article key={item.id}>
            <div>
              <strong>{item.name}</strong>
              <span>v{item.version}</span>
              <span>{!local ? "未安装" : local.version === item.version ? "已安装" : "本地 v" + local.version}</span>
            </div>
            {item.description && <p>{item.description}</p>}
          </article>
        );
      })}
    </section>
  );
}
