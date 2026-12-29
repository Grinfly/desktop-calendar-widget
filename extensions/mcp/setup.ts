export function setupText(exe: string) {
  const entry = { command: exe, args: ["--mcp"] };
  const command = '"' + exe + '" --mcp';
  const config = JSON.stringify({ mcpServers: { cando: entry } }, null, 2);
  const prompt = [
    "请把 CanDo 添加到你当前使用的 AI 客户端的本机 MCP 配置。",
    "服务名为 cando，传输方式为 stdio，可执行文件路径为 " + JSON.stringify(exe) +
      "（JSON 字符串），参数数组为 [\"--mcp\"]。无需密钥或 Node.js。",
    "请使用客户端原生配置格式，先备份配置，只新增或更新 cando 条目，移除该条目旧的密钥配置，保留其他服务。",
    "确认 CanDo 正在运行且 MCP 插件已启用。重新加载后调用 cando_get_settings 验证连接，不要修改待办或设置。",
    "如果无法直接配置或重载，请明确告诉我还需执行哪一步。",
  ].join("\n");
  return { prompt, command, config };
}

export function mountSetup(container: HTMLElement, exe: string) {
  const { prompt, command, config } = setupText(exe);
  const status = document.createElement("div");
  status.className = "extension-status";
  status.role = "status";
  const feedback = document.createElement("div");
  feedback.role = "status";
  feedback.className = "settings-hint";
  const fallback = document.createElement("textarea");
  fallback.readOnly = true;
  fallback.hidden = true;
  fallback.rows = 4;
  fallback.style.cssText = "width:100%;font:inherit;color:inherit;background:var(--field-bg)";
  fallback.setAttribute("aria-label", "手动复制");

  function button(label: string, value: string) {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "settings-action-button";
    el.textContent = label;
    el.onclick = async () => {
      fallback.hidden = true;
      try {
        await navigator.clipboard.writeText(value);
        feedback.textContent = label.slice(2) + "已复制";
      } catch {
        fallback.value = value;
        fallback.hidden = false;
        fallback.select();
        feedback.textContent = "请按 Ctrl+C 复制选中的内容";
      }
    };
    return el;
  }

  function section(title: string, hint: string, text: string, ...buttons: HTMLElement[]) {
    const block = document.createElement("section");
    block.style.cssText = "display:grid;gap:5px;min-width:0;padding:8px 0;border-top:1px solid var(--border)";
    const header = document.createElement("div");
    header.style.cssText = "display:flex;align-items:center;flex-wrap:wrap;gap:5px";
    const name = document.createElement("strong");
    name.style.marginRight = "auto";
    name.textContent = title;
    header.append(name, ...buttons);
    const note = document.createElement("p");
    note.className = "settings-hint";
    note.textContent = hint;
    const preview = document.createElement("div");
    preview.textContent = text;
    preview.style.cssText = "user-select:text;white-space:pre-wrap;overflow-wrap:anywhere;max-height:6.4em;overflow:auto;line-height:1.5;font-size:11px;padding:5px 7px;border:1px solid var(--border);border-radius:6px";
    preview.tabIndex = 0;
    block.append(header, note, preview);
    container.append(block);
  }

  container.append(status);
  section("交给 AI 配置", "复制指令，发给能编辑本机配置的 AI 助手。", prompt,
    button("复制指令", prompt));
  section("客户端配置", "选择 stdio。使用时请保持 CanDo 运行。配置为通用 JSON 格式。", command,
    button("复制配置", config), button("复制命令", command));
  container.append(feedback, fallback);
  return status;
}
