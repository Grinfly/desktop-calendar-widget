import type { ExtensionManifest } from "./types";

export type CatalogItem = Pick<ExtensionManifest, "id" | "name" | "version" | "description">;

const exampleUrl = "https://api.example.com/cando/v1/extensions";
const endpoint = import.meta.env.VITE_EXTENSION_CATALOG_URL?.trim() || exampleUrl;
export const exampleCatalog = endpoint === exampleUrl;

export function parseCatalog(value: unknown): CatalogItem[] {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) {
    throw new Error("扩展列表格式不正确");
  }
  const seen = new Set<string>();
  return value.items.map(item => {
    const { id, name, version, description = "" } = item ?? {};
    if (typeof id !== "string" || !id.trim() || seen.has(id) ||
        typeof name !== "string" || !name.trim() || typeof version !== "string" ||
        !version.trim() || typeof description !== "string") {
      throw new Error("扩展信息不完整或 ID 重复");
    }
    seen.add(id);
    return { id, name, version, description };
  });
}

export async function loadCatalog(signal: AbortSignal): Promise<CatalogItem[]> {
  const response = await fetch(exampleCatalog ? "/extensions.example.json" : endpoint, {
    signal, cache: "no-store", credentials: "omit", headers: { Accept: "application/json" },
  });
  if (!response.ok) throw new Error("扩展列表请求失败（HTTP " + response.status + "）");
  return parseCatalog(await response.json());
}
