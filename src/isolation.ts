import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chromium, type Browser } from "playwright-core";
import { PLAYWRIGHT_VERSION, PROFILES_DIR } from "./paths.js";
import { BASE_ARGS, extensionPaths, languagesFor, type LaunchSpec, type Launched } from "./launch.js";
import { STEALTH_ARGS, stealthScript, stealthUserAgent } from "./stealth.js";
import { log } from "./log.js";

const exec = promisify(execFile);
export const CONTAINER_IMAGE = `browserdock-chromium:${PLAYWRIGHT_VERSION}-cdp`;

async function docker(args: string[], input?: string) {
  if (input === undefined) {
    const { stdout } = await exec("docker", args, { maxBuffer: 16 * 1024 * 1024 });
    return stdout.trim();
  }
  return new Promise<string>((resolve, reject) => {
    const child = execFile("docker", args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(new Error(stderr.trim().split("\n").slice(-5).join("\n") || err.message)) : resolve(stdout.trim()),
    );
    child.stdin?.end(input);
  });
}

export async function dockerAvailable(): Promise<string | null> {
  try {
    return await docker(["version", "--format", "{{.Server.Version}}"]);
  } catch {
    return null;
  }
}

const ENTRYPOINT = `#!/bin/sh
CHROME="$(ls -d /ms-playwright/chromium-*/chrome-linux*/chrome 2>/dev/null | sort -V | tail -1)"
if [ "$1" = "--version" ]; then exec "$CHROME" --version; fi
socat TCP-LISTEN:9223,fork,reuseaddr,bind=0.0.0.0 TCP:127.0.0.1:9222 &
exec "$CHROME" --headless=new --remote-debugging-port=9222 --user-data-dir=/tmp/profile --no-sandbox --disable-dev-shm-usage "$@" about:blank
`;

function dockerfile() {
  const script = Buffer.from(ENTRYPOINT).toString("base64");
  return [
    `FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble`,
    `RUN apt-get update && apt-get install -y --no-install-recommends socat && rm -rf /var/lib/apt/lists/*`,
    `RUN echo ${script} | base64 -d > /usr/local/bin/browserdock-chrome && chmod +x /usr/local/bin/browserdock-chrome`,
    `USER pwuser`,
    `EXPOSE 9223`,
    `ENTRYPOINT ["/usr/local/bin/browserdock-chrome"]`,
    ``,
  ].join("\n");
}

let building: Promise<void> | null = null;

export async function ensureImage() {
  try {
    await docker(["image", "inspect", CONTAINER_IMAGE]);
    return;
  } catch {}
  building ??= (async () => {
    log.info(`building container image ${CONTAINER_IMAGE} (first run only, takes a minute)…`);
    await docker(["build", "-t", CONTAINER_IMAGE, "-"], dockerfile());
    log.info(`built ${CONTAINER_IMAGE}`);
  })().finally(() => {
    building = null;
  });
  await building;
}

let containerMajor: number | null = null;
async function containerChromeMajor() {
  if (containerMajor) return containerMajor;
  const out = await docker(["run", "--rm", CONTAINER_IMAGE, "--version"]);
  containerMajor = Number(out.match(/(\d+)\.\d+\.\d+/)?.[1]) || null;
  return containerMajor;
}

export async function launchContainer(spec: LaunchSpec): Promise<Launched> {
  if (!(await dockerAvailable())) {
    throw new Error("Container isolation needs Docker. Start Docker Desktop, Colima or OrbStack and try again.");
  }
  await ensureImage();
  const extPaths = extensionPaths(spec.extensions);
  const name = `browserdock-${spec.id.replace(/[^a-zA-Z0-9_.-]/g, "")}-${Date.now().toString(36)}`;
  const args = ["run", "-d", "--rm", "--name", name, "--init", "--shm-size", "1g", "-p", "127.0.0.1::9223"];
  const memory = spec.memoryLimitMB ? `${spec.memoryLimitMB}m` : (process.env.BROWSERDOCK_CONTAINER_MEMORY ?? "2g");
  args.push("--memory", memory, "--cpus", process.env.BROWSERDOCK_CONTAINER_CPUS ?? "2");
  args.push("--security-opt", "no-new-privileges", "--label", "browserdock=1");
  if (spec.containerRuntime) args.push("--runtime", spec.containerRuntime);
  if (spec.timezone) args.push("-e", `TZ=${spec.timezone}`);
  if (spec.locale) args.push("-e", `LANG=${spec.locale.replace("-", "_")}.UTF-8`, "-e", `LANGUAGE=${spec.locale}`);
  const mounted = extPaths.map((p, i) => {
    args.push("-v", `${p}:/ext/${i}:ro`);
    return `/ext/${i}`;
  });
  args.push(CONTAINER_IMAGE);

  let userAgent = spec.userAgent;
  if (!userAgent && spec.stealth) {
    const major = await containerChromeMajor().catch(() => null);
    if (major) userAgent = stealthUserAgent(major, spec.os);
  }
  args.push(
    ...BASE_ARGS.filter((a) => !a.includes("mock-keychain")),
    `--window-size=${spec.viewport.width},${spec.viewport.height}`,
    ...(spec.stealth ? STEALTH_ARGS : []),
    ...(userAgent ? [`--user-agent=${userAgent}`] : []),
    ...(spec.locale ? [`--lang=${spec.locale}`] : []),
    ...(spec.proxy ? [`--proxy-server=${spec.proxy.server}`] : []),
    ...(spec.proxy?.bypass ? [`--proxy-bypass-list=${spec.proxy.bypass}`] : []),
    ...(spec.ignoreHTTPSErrors ? ["--ignore-certificate-errors"] : []),
    ...(mounted.length ? [`--disable-extensions-except=${mounted.join(",")}`, `--load-extension=${mounted.join(",")}`] : []),
  );
  await docker(args);
  const remove = async () => {
    try {
      await docker(["rm", "-f", name]);
    } catch {}
  };

  try {
    const mapping = await docker(["port", name, "9223/tcp"]);
    const port = Number(mapping.split("\n")[0].split(":").pop());
    let cdpUrl = "";
    const deadline = Date.now() + 30_000;
    while (!cdpUrl) {
      try {
        const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) });
        cdpUrl = ((await res.json()) as { webSocketDebuggerUrl: string }).webSocketDebuggerUrl;
      } catch (err) {
        if (Date.now() > deadline) throw new Error(`Container browser did not start: ${(err as Error).message}`);
        await new Promise((r) => setTimeout(r, 300));
      }
    }
    cdpUrl = cdpUrl.replace(/^ws:\/\/[^/]+/, `ws://127.0.0.1:${port}`);
    const browser: Browser = await chromium.connectOverCDP(cdpUrl);
    const context = browser.contexts()[0];
    const stateFile = spec.profile ? path.join(PROFILES_DIR, spec.profile, "container-state.json") : null;
    if (stateFile && fs.existsSync(stateFile)) await context.setStorageState(stateFile).catch(() => {});
    if (spec.geolocation) {
      await context.grantPermissions(["geolocation"]);
      await context.setGeolocation(spec.geolocation);
    }
    if (spec.proxy?.username) {
      await context.setHTTPCredentials({ username: spec.proxy.username, password: spec.proxy.password ?? "" });
    }
    if (spec.stealth) await context.addInitScript(stealthScript({ os: spec.os, languages: languagesFor(spec.locale) }));
    for (const page of context.pages()) await page.setViewportSize(spec.viewport).catch(() => {});

    return {
      context,
      cdpUrl,
      label: `container ${name}${spec.containerRuntime ? ` (runtime ${spec.containerRuntime})` : ""}`,
      memoryMarker: null,
      container: name,
      async dispose() {
        if (stateFile && spec.persist) {
          try {
            fs.mkdirSync(path.dirname(stateFile), { recursive: true });
            await context.storageState({ path: stateFile });
          } catch (err) {
            log.warn(`could not save profile state for ${spec.profile}: ${(err as Error).message}`);
          }
        }
        try {
          await browser.close();
        } catch {}
        await remove();
      },
    };
  } catch (err) {
    await remove();
    throw err;
  }
}

export async function containerMemoryMB(name: string): Promise<number | null> {
  try {
    const out = await docker(["stats", "--no-stream", "--format", "{{.MemUsage}}", name]);
    const m = out.match(/([\d.]+)\s*([KMG]i?B)/i);
    if (!m) return null;
    const n = Number(m[1]);
    const unit = m[2].toUpperCase();
    return Math.round(unit.startsWith("G") ? n * 1024 : unit.startsWith("K") ? n / 1024 : n);
  } catch {
    return null;
  }
}

export async function removeStaleContainers() {
  try {
    const ids = await docker(["ps", "-aq", "--filter", "label=browserdock=1"]);
    if (ids) await docker(["rm", "-f", ...ids.split("\n")]);
  } catch {}
}
