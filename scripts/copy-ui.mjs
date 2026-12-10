import fs from "node:fs";

fs.rmSync("dist/ui", { recursive: true, force: true });
fs.cpSync("src/ui", "dist/ui", { recursive: true });

if (process.platform !== "win32") fs.chmodSync("dist/cli.js", 0o755);
