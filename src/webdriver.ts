import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import http from "node:http";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { DRIVERS_DIR } from "./paths.js";
import { readZip } from "./zip.js";
import type { Session } from "./session.js";
import { log } from "./log.js";

type Driver = { proc: ChildProcess; port: number; ready: Promise<void> };
const drivers = new Map<string, Driver>();

function platform() {
  if (process.platform === "darwin") return process.arch === "arm64" ? "mac-arm64" : "mac-x64";
  if (process.platform === "win32") return "win64";
  return process.arch === "x64" ? "linux64" : `linux-${process.arch}`;
}

function driverMajor(bin: string) {
  try {
    return Number(execFileSync(bin, ["--version"], { timeout: 5000 }).toString().match(/ChromeDriver (\d+)/)?.[1]) || null;
  } catch {
    return null;
  }
}

const downloads = new Map<number, Promise<string>>();

async function chromedriverFor(major: number): Promise<string> {
  const override = process.env.BROWSERDOCK_CHROMEDRIVER;
  if (override) return override;
  const exe = process.platform === "win32" ? "chromedriver.exe" : "chromedriver";
  const cached = path.join(DRIVERS_DIR, String(major), exe);
  if (fs.existsSync(cached)) return cached;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate) && driverMajor(candidate) === major) return candidate;
  }
  let pending = downloads.get(major);
  if (!pending) {
    pending = (async () => {
      log.info(`downloading ChromeDriver ${major} for Selenium…`);
      const index = (await (
        await fetch("https://googlechromelabs.github.io/chrome-for-testing/latest-versions-per-milestone-with-downloads.json")
      ).json()) as { milestones: Record<string, { downloads: { chromedriver?: { platform: string; url: string }[] } }> };
      const entry = index.milestones[String(major)]?.downloads.chromedriver?.find((d) => d.platform === platform());
      if (!entry) throw new Error(`No ChromeDriver ${major} for ${platform()}. Set BROWSERDOCK_CHROMEDRIVER to a matching binary.`);
      const zip = Buffer.from(await (await fetch(entry.url)).arrayBuffer());
      const file = readZip(zip).find((f) => path.basename(f.name) === exe);
      if (!file) throw new Error("ChromeDriver archive has no binary");
      fs.mkdirSync(path.dirname(cached), { recursive: true });
      fs.writeFileSync(cached, file.data, { mode: 0o755 });
      return cached;
    })().finally(() => downloads.delete(major));
    downloads.set(major, pending);
  }
  return pending;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function browserMajor(session: Session) {
  const base = new URL(session.cdpUrl);
  const res = await fetch(`http://${base.host}/json/version`);
  const json = (await res.json()) as { Browser: string };
  return Number(json.Browser.match(/\/(\d+)\./)?.[1]);
}

async function driverFor(session: Session): Promise<Driver> {
  const existing = drivers.get(session.id);
  if (existing) return existing;
  const major = await browserMajor(session);
  const bin = await chromedriverFor(major);
  const port = await freePort();
  const proc = spawn(bin, [`--port=${port}`, "--allowed-origins=*"], { stdio: "ignore" });
  let spawnError: Error | null = null;
  proc.on("error", (err) => (spawnError = err));
  const ready = (async () => {
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      if (spawnError) throw new Error(`ChromeDriver failed to start: ${(spawnError as Error).message}`);
      if (proc.exitCode !== null) throw new Error(`ChromeDriver exited with code ${proc.exitCode}. Set BROWSERDOCK_CHROMEDRIVER to a ChromeDriver ${major} built for this machine.`);
      try {
        const res = await fetch(`http://127.0.0.1:${port}/status`);
        if (res.ok) return;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error("ChromeDriver did not start");
  })();
  ready.catch(() => {
    proc.kill();
    drivers.delete(session.id);
  });
  const driver = { proc, port, ready };
  drivers.set(session.id, driver);
  proc.on("exit", () => drivers.delete(session.id));
  session.once("closed", () => {
    proc.kill();
    drivers.delete(session.id);
  });
  return driver;
}

function rewriteNewSession(body: Buffer, session: Session) {
  let parsed: Record<string, any> = {};
  try {
    parsed = JSON.parse(body.toString("utf8") || "{}");
  } catch {}
  const always = { ...(parsed.capabilities?.alwaysMatch ?? {}) };
  for (const key of Object.keys(always)) {
    if (!["pageLoadStrategy", "timeouts", "unhandledPromptBehavior", "strictFileInteractability", "acceptInsecureCerts"].includes(key)) {
      delete always[key];
    }
  }
  const debuggerAddress = new URL(session.cdpUrl).host;
  always.browserName = "chrome";
  always["goog:chromeOptions"] = { debuggerAddress };
  return Buffer.from(JSON.stringify({ capabilities: { alwaysMatch: always, firstMatch: [{}] } }));
}

export async function proxyWebDriver(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  session: Session,
  rest: string,
  body: Buffer,
) {
  session.touch();
  if (req.method === "DELETE" && /^session\/[^/]+\/?$/.test(rest)) {
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify({ value: null }));
  }
  const driver = await driverFor(session);
  await driver.ready;
  const payload = req.method === "POST" && rest.replace(/\/$/, "") === "session" ? rewriteNewSession(body, session) : body;
  await new Promise<void>((resolve) => {
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: driver.port,
        path: `/${rest}`,
        method: req.method,
        headers: { "content-type": "application/json; charset=utf-8", "content-length": String(payload.length) },
      },
      (up) => {
        res.writeHead(up.statusCode ?? 502, { "content-type": up.headers["content-type"] ?? "application/json" });
        up.pipe(res);
        up.on("end", resolve);
      },
    );
    upstream.on("error", (err) => {
      res.writeHead(502, { "content-type": "application/json" });
      res.end(JSON.stringify({ value: { error: "unknown error", message: err.message } }));
      resolve();
    });
    upstream.end(payload);
  });
}
