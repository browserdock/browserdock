import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const VERSION: string = require("../package.json").version;
export const PLAYWRIGHT_VERSION: string = require("playwright-core/package.json").version;

export const HOME_DIR = process.env.BROWSERDOCK_HOME ?? path.join(os.homedir(), ".browserdock");
export const PROFILES_DIR = path.join(HOME_DIR, "profiles");
export const DOWNLOADS_DIR = path.join(HOME_DIR, "downloads");
export const UPLOADS_DIR = path.join(HOME_DIR, "uploads");
export const RECORDINGS_DIR = path.join(HOME_DIR, "recordings");
export const PLUGINS_DIR = path.join(HOME_DIR, "plugins");
export const EXTENSIONS_DIR = path.join(HOME_DIR, "extensions");
export const DRIVERS_DIR = path.join(HOME_DIR, "drivers");
export const CONFIG_FILE = path.join(HOME_DIR, "config.json");
export const DEFAULT_PORT = Number(process.env.BROWSERDOCK_PORT ?? 9700);
export const DEFAULT_HOST = process.env.BROWSERDOCK_HOST ?? "127.0.0.1";

export function baseUrl(port = DEFAULT_PORT, host = DEFAULT_HOST) {
  return `http://${host === "0.0.0.0" ? "127.0.0.1" : host}:${port}`;
}
