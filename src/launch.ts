import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import { resolveBrowser } from "./browser.js";
import { PROFILES_DIR } from "./paths.js";
import { getExtension } from "./extensions.js";
import { STEALTH_ARGS, chromeMajorVersion, stealthScript, stealthUserAgent, type StealthOS } from "./stealth.js";

export type ProxyConfig = { server: string; username?: string; password?: string; bypass?: string };

export type LaunchSpec = {
  id: string;
  profile: string | null;
  persist: boolean;
  headless: boolean;
  viewport: { width: number; height: number };
  proxy: ProxyConfig | null;
  userAgent: string | null;
  locale: string | null;
  timezone: string | null;
  geolocation: { latitude: number; longitude: number; accuracy?: number } | null;
  extensions: string[];
  stealth: boolean;
  os: StealthOS;
  ignoreHTTPSErrors: boolean;
  containerRuntime?: string;
  memoryLimitMB?: number;
};

export type Launched = {
  context: BrowserContext;
  cdpUrl: string;
  label: string;
  memoryMarker: string | null;
  container: string | null;
  dispose: () => Promise<void>;
};

export const BASE_ARGS = [
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-timer-throttling",
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-features=Translate,MediaRouter,OptimizationHints",
  "--password-store=basic",
  "--use-mock-keychain",
];

export function extensionArgs(paths: string[]) {
  if (!paths.length) return [];
  return [`--disable-extensions-except=${paths.join(",")}`, `--load-extension=${paths.join(",")}`];
}

export function extensionPaths(ids: string[]) {
  return ids.map((id) => {
    const ext = getExtension(id);
    if (!ext) throw new Error(`No extension "${id}". Upload it with POST /v1/extensions first.`);
    return ext.path;
  });
}

export function languagesFor(locale: string | null) {
  if (!locale) return ["en-US", "en"];
  const base = locale.split("-")[0];
  return base === locale ? [locale] : [locale, base];
}

function copyProfile(src: string, dest: string) {
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (p) => !/Singleton(Lock|Socket|Cookie)$|DevToolsActivePort$/.test(p),
  });
}

async function readDevToolsPort(dir: string, timeoutMs = 10_000) {
  const file = path.join(dir, "DevToolsActivePort");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const [port, wsPath] = fs.readFileSync(file, "utf8").trim().split("\n");
      if (port && wsPath) return `ws://127.0.0.1:${port}${wsPath}`;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("Browser did not open its DevTools port");
}

export async function launchLocal(spec: LaunchSpec): Promise<Launched> {
  const extPaths = extensionPaths(spec.extensions);
  const target = resolveBrowser({ needExtensions: extPaths.length > 0 });
  let userDataDir: string;
  let temp = false;
  if (spec.profile && spec.persist) {
    userDataDir = path.join(PROFILES_DIR, spec.profile);
    fs.mkdirSync(userDataDir, { recursive: true });
    try {
      fs.rmSync(path.join(userDataDir, "DevToolsActivePort"), { force: true });
    } catch {}
  } else {
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "browserdock-"));
    temp = true;
    const source = spec.profile ? path.join(PROFILES_DIR, spec.profile) : null;
    if (source && fs.existsSync(source)) copyProfile(source, userDataDir);
  }

  let userAgent = spec.userAgent;
  if (!userAgent && spec.stealth && spec.headless && target.executablePath) {
    const major = chromeMajorVersion(target.executablePath);
    if (major) userAgent = stealthUserAgent(major, spec.os);
  }

  const args = [
    ...BASE_ARGS,
    "--remote-debugging-port=0",
    `--window-size=${spec.viewport.width},${spec.viewport.height + 90}`,
    ...(spec.stealth ? STEALTH_ARGS : []),
    ...extensionArgs(extPaths),
    ...(spec.locale ? [`--lang=${spec.locale}`] : []),
  ];
  const ignoreDefaultArgs = ["--enable-automation", ...(extPaths.length ? ["--disable-extensions"] : [])];

  let context: BrowserContext;
  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: target.executablePath,
      channel: target.channel,
      headless: spec.headless,
      viewport: spec.viewport,
      acceptDownloads: true,
      proxy: spec.proxy ?? undefined,
      userAgent: userAgent ?? undefined,
      locale: spec.locale ?? undefined,
      timezoneId: spec.timezone ?? undefined,
      geolocation: spec.geolocation ?? undefined,
      permissions: spec.geolocation ? ["geolocation"] : undefined,
      ignoreHTTPSErrors: spec.ignoreHTTPSErrors,
      args,
      ignoreDefaultArgs,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  } catch (err) {
    if (temp) fs.rmSync(userDataDir, { recursive: true, force: true });
    throw new Error(`Failed to launch browser (${target.label}): ${(err as Error).message.split("\n")[0]}`);
  }
  if (spec.stealth) await context.addInitScript(stealthScript({ os: spec.os, languages: languagesFor(spec.locale) }));

  let cdpUrl: string;
  try {
    cdpUrl = await readDevToolsPort(userDataDir);
  } catch (err) {
    await context.close().catch(() => {});
    if (temp) fs.rmSync(userDataDir, { recursive: true, force: true });
    throw err;
  }

  return {
    context,
    cdpUrl,
    label: target.label,
    memoryMarker: `--user-data-dir=${userDataDir}`,
    container: null,
    async dispose() {
      try {
        await context.close();
      } catch {}
      if (temp) fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}
