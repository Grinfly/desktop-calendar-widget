import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const root = fileURLToPath(new URL("../../", import.meta.url));
execFileSync(process.execPath, ["scripts/build-extension.mjs", "mcp"], { cwd: root, stdio: "inherit" });
const output = fileURLToPath(new URL("../../dist-extensions/cando-mcp.mjs", import.meta.url));
await build({
  absWorkingDir: root,
  entryPoints: ["extensions/mcp/server/server.mjs"],
  bundle: true, platform: "node", format: "esm", target: "node22",
  banner: { js: 'import {createRequire} from "node:module";const require=createRequire(import.meta.url);' },
  outfile: output, minify: true, charset: "utf8",
});
writeFileSync(new URL("../../dist-extensions/cando-mcp.toml", import.meta.url),
  ['[mcp_servers.cando]', 'command = ' + JSON.stringify(process.execPath),
    'args = [' + JSON.stringify(output) + ']', '[mcp_servers.cando.env]',
    'CANDO_MCP_KEY = "替换为插件生成的密钥"', ''].join("\n"), "utf8");
