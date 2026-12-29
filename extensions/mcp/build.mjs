import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../../", import.meta.url));
execFileSync(process.execPath, ["scripts/build-extension.mjs", "mcp"], { cwd: root, stdio: "inherit" });
