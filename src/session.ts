import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {
  type BrowserContext,
  type CDPSession,
  type Download,
  type Page,
  type Request,
  type Route,
} from "playwright-core";
import { DOWNLOADS_DIR, PROFILES_DIR, UPLOADS_DIR } from "./paths.js";
import { c, log } from "./log.js";
import { runAction, type ActionResult } from "./actions.js";
import { Recorder, type RecordingMeta } from "./recorder.js";
import { containerMemoryMB, launchContainer } from "./isolation.js";
import { launchLocal, type LaunchSpec, type Launched, type ProxyConfig } from "./launch.js";
import { captchaConfigFromEnv, detectCaptcha, solveCaptcha } from "./captcha.js";
import { domainAllowed, isAdHost } from "./adblock.js";
import { processTreeMemoryMB } from "./procmem.js";
import { hostOS, type StealthOS } from "./stealth.js";
import { closeRenderer } from "./web.js";
import { runHook } from "./hooks.js";

export type Isolation = "local" | "container";

export type SessionOptions = {
  id?: string;
  profile?: string;
  persist?: boolean;
  headless?: boolean;
  viewport?: { width: number; height: number };
  isolation?: Isolation;
  record?: boolean;
  proxy?: ProxyConfig | string | null;
  userAgent?: string;
  locale?: string;
  timezone?: string;
  geolocation?: { latitude: number; longitude: number; accuracy?: number };
  extensions?: string[];
  stealth?: boolean;
  os?: StealthOS;
  blockAds?: boolean;
  allowedDomains?: string[];
  ignoreHTTPSErrors?: boolean;
  solveCaptchas?: boolean;
  captchaImageSelector?: string;
  captchaInputSelector?: string;
  timeout?: number;
  keepAlive?: boolean;
  metadata?: Record<string, unknown>;
  source?: "native" | "browserbase";
  memoryLimitMB?: number;
};

export type SessionSettings = {
  profile: string | null;
  persist: boolean;
  headless: boolean;
  isolation: Isolation;
  viewport: { width: number; height: number };
  proxy: string | null;
  userAgent: string | null;
  locale: string | null;
  timezone: string | null;
  geolocation: { latitude: number; longitude: number; accuracy?: number } | null;
  extensions: string[];
  stealth: boolean;
  os: StealthOS;
  ignoreHTTPSErrors: boolean;
  solveCaptchas: boolean;
  captchaImageSelector: string | null;
  captchaInputSelector: string | null;
  timeout: number | null;
  keepAlive: boolean;
  metadata: Record<string, unknown>;
  source: "native" | "browserbase";
  memoryLimitMB: number | null;
};

export type CloseReason = "stopped" | "released" | "disconnected" | "timeout" | "idle" | "memory" | "crashed" | "shutdown";

export type ConsoleEntry = { ts: string; type: string; text: string; url: string; tab: string };

export type CdpLogEntry = {
  method: string;
  pageId: number;
  sessionId: string;
  frameId?: string;
  timestamp: number;
  request: { timestamp: number; params: Record<string, unknown>; rawBody: string };
  response?: { timestamp: number; result: Record<string, unknown>; rawBody: string };
};

export type TabInfo = { id: string; index: number; url: string; title: string; active: boolean };

export type SessionInfo = {
  id: string;
  profile: string | null;
  ephemeral: boolean;
  headless: boolean;
  isolation: Isolation;
  url: string;
  title: string;
  createdAt: string;
  tabs: TabInfo[];
  recording: { id: string; startedAt: string } | null;
  network: NetworkRules;
  downloads: number;
  watchers: { name: string }[];
  controller: string | null;
  controllerId: string | null;
  preview: boolean;
  settings: Omit<SessionSettings, "proxy"> & { proxy: string | null };
  expiresAt: string | null;
  memoryMB: number | null;
  cdpClients: number;
  console: number;
};

export type ActionLogEntry = {
  ts: string;
  sessionId: string;
  action: string;
  summary: string;
  ok: boolean;
  ms: number;
  error?: string;
};

export type NetworkRules = {
  block: string[];
  blockTypes: string[];
  headers: Record<string, string>;
  offline: boolean;
  blockAds: boolean;
  allowedDomains: string[];
};

const EMPTY_RULES: NetworkRules = { block: [], blockTypes: [], headers: {}, offline: false, blockAds: false, allowedDomains: [] };

export type NetworkEntry = {
  id: number;
  ts: string;
  method: string;
  url: string;
  type: string;
  state: "pending" | "done" | "failed";
  status: number | null;
  ms: number | null;
  blocked: boolean;
  error?: string;
};

export type DownloadEntry = {
  name: string;
  url: string;
  path: string;
  size: number | null;
  ts: string;
  state: "saving" | "done" | "failed";
  error?: string;
};

export type Frame = { data: string; width: number; height: number };

const PROFILE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const SESSION_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function patternToTest(pattern: string): (url: string) => boolean {
  if (!pattern.includes("*")) return (url) => url.includes(pattern);
  const re = new RegExp("^" + pattern.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$");
  return (url) => re.test(url);
}

export class Session extends EventEmitter {
  readonly createdAt = new Date();
  readonly logs: ActionLogEntry[] = [];
  readonly networkLog: NetworkEntry[] = [];
  readonly downloads: DownloadEntry[] = [];
  readonly consoleLog: ConsoleEntry[] = [];
  readonly cdpLog: CdpLogEntry[] = [];
  readonly signingKey = crypto.randomBytes(24).toString("base64url");
  readonly watchers = new Map<string, { name: string }>();
  controller: { clientId: string; name: string } | null = null;
  page!: Page;
  lastFrame: Frame | null = null;
  recorder: Recorder | null = null;
  closed = false;
  network: NetworkRules = { ...EMPTY_RULES };
  cdpClients = 0;
  lastActivity = Date.now();
  expiresAt: Date | null = null;
  memoryMB: number | null = null;
  closeReason: CloseReason | null = null;
  private solving = new WeakSet<Page>();
  private tabIds = new WeakMap<Page, string>();
  private tabCounter = 0;
  private cdp: CDPSession | null = null;
  private screencastUsers = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private routeInstalled = false;
  private requestIds = new WeakMap<Request, NetworkEntry>();
  private requestCounter = 0;
  private blockTests: ((url: string) => boolean)[] = [];

  readonly context: BrowserContext;

  constructor(
    readonly id: string,
    readonly launched: Launched,
    readonly settings: SessionSettings,
    readonly allowLocalFiles: boolean,
  ) {
    super();
    this.setMaxListeners(200);
    this.context = launched.context;
    if (settings.timeout) this.expiresAt = new Date(Date.now() + settings.timeout * 1000);
  }

  get profile() {
    return this.settings.profile;
  }

  get headless() {
    return this.settings.headless;
  }

  get isolation() {
    return this.settings.isolation;
  }

  get ephemeral() {
    return this.profile === null;
  }

  get cdpUrl() {
    return this.launched.cdpUrl;
  }

  touch() {
    this.lastActivity = Date.now();
  }

  async init() {
    this.context.setDefaultTimeout(10_000);
    this.context.setDefaultNavigationTimeout(30_000);
    for (const page of this.context.pages()) this.watchPage(page);
    this.page = this.context.pages()[0] ?? (await this.context.newPage());
    if (!this.tabIds.has(this.page)) this.watchPage(this.page);
    this.context.on("page", (page) => {
      if (!this.tabIds.has(page)) this.watchPage(page);
      this.setActivePage(page);
    });
    this.context.on("request", (req) => this.onRequest(req));
    this.context.on("requestfinished", (req) => void this.onRequestDone(req));
    this.context.on("requestfailed", (req) => this.onRequestFailed(req));
    this.context.on("close", () => {
      if (!this.closed) void this.close("crashed");
    });
  }

  private watchPage(page: Page) {
    this.tabIds.set(page, `t${++this.tabCounter}`);
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      if (page === this.page) this.recorder?.event("navigate", { url: frame.url() });
      this.emit("update");
    });
    page.on("load", () => {
      this.emit("update");
      if (this.settings.solveCaptchas) void this.autoSolve(page);
    });
    page.on("download", (download) => void this.saveDownload(download));
    page.on("console", (msg) => {
      const text = msg.text();
      this.pushConsole({ ts: new Date().toISOString(), type: msg.type(), text, url: page.url(), tab: this.tabId(page) });
    });
    page.on("pageerror", (err) => {
      this.pushConsole({ ts: new Date().toISOString(), type: "pageerror", text: err.message, url: page.url(), tab: this.tabId(page) });
    });
    page.on("close", () => {
      if (this.closed) return;
      if (page === this.page) {
        const next = this.context.pages().filter((p) => p !== page).at(-1);
        if (next) this.setActivePage(next);
      }
      this.emit("update");
    });
  }

  private pushConsole(entry: ConsoleEntry) {
    if (entry.text.length > 4000) entry.text = entry.text.slice(0, 4000) + "…";
    this.consoleLog.push(entry);
    if (this.consoleLog.length > 1000) this.consoleLog.splice(0, this.consoleLog.length - 1000);
    this.recorder?.event("console", { level: entry.type, text: entry.text.slice(0, 500) });
    this.emit("console", entry);
  }

  recordCdp(entry: CdpLogEntry) {
    this.cdpLog.push(entry);
    if (this.cdpLog.length > 2000) this.cdpLog.splice(0, this.cdpLog.length - 2000);
  }

  private async autoSolve(page: Page) {
    const config = captchaConfigFromEnv();
    if (!config || this.solving.has(page) || this.closed) return;
    this.solving.add(page);
    try {
      const found = await detectCaptcha(page, {
        imageSelector: this.settings.captchaImageSelector ?? undefined,
        inputSelector: this.settings.captchaInputSelector ?? undefined,
      });
      if (!found) return;
      const started = Date.now();
      this.emit("captcha", { state: "solving", kind: found.kind });
      try {
        const result = await solveCaptcha(page, config, found);
        this.record({ action: "solve_captcha", summary: `auto ${result.kind}`, ok: true, ms: result.ms });
      } catch (err) {
        this.record({ action: "solve_captcha", summary: `auto ${found.kind}`, ok: false, ms: Date.now() - started, error: cleanError(err) });
      }
    } catch {
    } finally {
      this.solving.delete(page);
    }
  }

  async solveCaptchaNow(timeoutMs?: number) {
    const config = captchaConfigFromEnv();
    if (!config) {
      throw new Error("No CAPTCHA solver configured. Set BROWSERDOCK_CAPTCHA_PROVIDER (capsolver or 2captcha) and BROWSERDOCK_CAPTCHA_API_KEY.");
    }
    const found = await detectCaptcha(this.page, {
      imageSelector: this.settings.captchaImageSelector ?? undefined,
      inputSelector: this.settings.captchaInputSelector ?? undefined,
    });
    if (!found) return null;
    return solveCaptcha(this.page, config, found, timeoutMs);
  }

  tabId(page: Page) {
    return this.tabIds.get(page) ?? "?";
  }

  setActivePage(page: Page) {
    if (page === this.page) return;
    this.page = page;
    this.recorder?.event("tab", { tab: this.tabId(page), url: page.url() });
    this.emit("update");
    if (this.screencastUsers > 0) void this.restartScreencast();
  }

  async listTabs(): Promise<TabInfo[]> {
    return Promise.all(
      this.context.pages().map(async (p, index) => ({
        id: this.tabId(p),
        index,
        url: p.url(),
        title: await p.title().catch(() => ""),
        active: p === this.page,
      })),
    );
  }

  private findTab(ref: string | number): Page {
    const pages = this.context.pages();
    const page =
      typeof ref === "number" || /^\d+$/.test(ref)
        ? pages[Number(ref)]
        : pages.find((p) => this.tabId(p) === ref);
    if (!page) throw new Error(`No tab "${ref}". Open tabs: ${pages.map((p) => this.tabId(p)).join(", ")}`);
    return page;
  }

  async newTab(url?: string): Promise<TabInfo> {
    const page = await this.context.newPage();
    this.setActivePage(page);
    if (url) await page.goto(url, { waitUntil: "domcontentloaded" });
    return (await this.listTabs()).find((t) => t.id === this.tabId(page))!;
  }

  async switchTab(ref: string | number): Promise<TabInfo> {
    const page = this.findTab(ref);
    this.setActivePage(page);
    await page.bringToFront().catch(() => {});
    return (await this.listTabs()).find((t) => t.id === this.tabId(page))!;
  }

  async closeTab(ref?: string | number): Promise<string> {
    const page = ref === undefined ? this.page : this.findTab(ref);
    const id = this.tabId(page);
    if (this.context.pages().length === 1) {
      const fresh = await this.context.newPage();
      this.setActivePage(fresh);
    }
    await page.close();
    return id;
  }

  resolveUploadPath(file: string) {
    const uploadDir = path.join(UPLOADS_DIR, this.id);
    const candidate = path.resolve(uploadDir, file);
    if (candidate.startsWith(uploadDir + path.sep) && fs.existsSync(candidate)) return candidate;
    if (!this.allowLocalFiles) {
      throw new Error(`File "${file}" not found. Upload it first with POST /api/sessions/${this.id}/files.`);
    }
    const local = path.resolve(file.replace(/^~(?=$|\/)/, os.homedir()));
    if (!fs.existsSync(local)) throw new Error(`File not found: ${local}`);
    return local;
  }

  private async saveDownload(download: Download) {
    const dir = path.join(DOWNLOADS_DIR, this.id);
    fs.mkdirSync(dir, { recursive: true });
    const suggested = download.suggestedFilename().replace(/[/\\]/g, "_") || "download";
    const ext = path.extname(suggested);
    let name = suggested;
    for (let i = 1; fs.existsSync(path.join(dir, name)) || this.downloads.some((d) => d.name === name); i++) {
      name = `${path.basename(suggested, ext)} (${i})${ext}`;
    }
    const entry: DownloadEntry = {
      name,
      url: download.url(),
      path: path.join(dir, name),
      size: null,
      ts: new Date().toISOString(),
      state: "saving",
    };
    this.downloads.push(entry);
    this.emit("downloads");
    try {
      await download.saveAs(entry.path);
      entry.size = fs.statSync(entry.path).size;
      entry.state = "done";
      log.info(`${c.cyan(this.id)} downloaded ${name} ${c.dim(entry.path)}`);
      this.recorder?.event("download", { name, size: entry.size });
    } catch (err) {
      entry.state = "failed";
      entry.error = cleanError(err);
    }
    this.emit("downloads");
  }

  async setNetwork(patch: Partial<NetworkRules> & { clear?: boolean }): Promise<NetworkRules> {
    const base: NetworkRules = patch.clear ? { ...EMPTY_RULES } : this.network;
    const next: NetworkRules = {
      block: [...new Set([...base.block, ...(patch.block ?? [])])],
      blockTypes: [...new Set([...base.blockTypes, ...(patch.blockTypes ?? [])])],
      headers: { ...base.headers, ...(patch.headers ?? {}) },
      offline: patch.offline ?? base.offline,
      blockAds: patch.blockAds ?? base.blockAds,
      allowedDomains: patch.allowedDomains ?? base.allowedDomains,
    };
    this.network = next;
    this.blockTests = next.block.map(patternToTest);
    await this.context.setExtraHTTPHeaders(next.headers);
    await this.context.setOffline(next.offline);
    const needsRoute = next.block.length > 0 || next.blockTypes.length > 0 || next.blockAds || next.allowedDomains.length > 0;
    if (needsRoute && !this.routeInstalled) {
      await this.context.route("**/*", this.routeHandler);
      this.routeInstalled = true;
    } else if (!needsRoute && this.routeInstalled) {
      await this.context.unroute("**/*", this.routeHandler);
      this.routeInstalled = false;
    }
    this.emit("update");
    return next;
  }

  private routeHandler = (route: Route, request: Request) => {
    const url = request.url();
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {}
    const rules = this.network;
    const offDomain =
      rules.allowedDomains.length > 0 &&
      request.isNavigationRequest() &&
      request.frame() === request.frame().page().mainFrame() &&
      /^https?:/.test(url) &&
      !domainAllowed(host, rules.allowedDomains);
    if (
      offDomain ||
      rules.blockTypes.includes(request.resourceType()) ||
      (rules.blockAds && host && isAdHost(host)) ||
      this.blockTests.some((t) => t(url))
    ) {
      const entry = this.requestIds.get(request);
      if (entry) entry.blocked = true;
      return route.abort("blockedbyclient").catch(() => {});
    }
    return route.fallback().catch(() => {});
  };

  private onRequest(req: Request) {
    const url = req.url();
    if (url.startsWith("data:")) return;
    const entry: NetworkEntry = {
      id: ++this.requestCounter,
      ts: new Date().toISOString(),
      method: req.method(),
      url,
      type: req.resourceType(),
      state: "pending",
      status: null,
      ms: null,
      blocked: false,
    };
    this.requestIds.set(req, entry);
    this.networkLog.push(entry);
    if (this.networkLog.length > 1000) this.networkLog.splice(0, this.networkLog.length - 1000);
    this.emit("network", entry);
  }

  private async onRequestDone(req: Request) {
    const entry = this.requestIds.get(req);
    if (!entry) return;
    const response = await req.response().catch(() => null);
    entry.state = "done";
    entry.status = response?.status() ?? null;
    entry.ms = Date.now() - Date.parse(entry.ts);
    this.emit("network", entry);
  }

  private onRequestFailed(req: Request) {
    const entry = this.requestIds.get(req);
    if (!entry) return;
    entry.state = "failed";
    entry.ms = Date.now() - Date.parse(entry.ts);
    entry.error = req.failure()?.errorText;
    if (entry.error?.includes("BLOCKED_BY_CLIENT")) entry.blocked = true;
    this.emit("network", entry);
  }

  async startRecording(): Promise<RecordingMeta> {
    if (this.recorder) throw new Error(`Session ${this.id} is already recording (${this.recorder.meta.id})`);
    const title = await this.page.title().catch(() => "");
    this.recorder = new Recorder(this.id, this.profile, this.page.url(), title);
    if (this.lastFrame) this.recorder.frame(this.lastFrame);
    await this.acquireScreencast();
    log.info(`${c.cyan(this.id)} recording ${this.recorder.meta.id}`);
    this.emit("update");
    return this.recorder.meta;
  }

  async stopRecording(): Promise<RecordingMeta> {
    const recorder = this.recorder;
    if (!recorder) throw new Error(`Session ${this.id} is not recording`);
    this.recorder = null;
    const current = await Promise.all([this.page.url(), this.page.title()]).then(([url, title]) => ({ url, title })).catch(() => undefined);
    const meta = recorder.stop(current);
    await this.releaseScreencast();
    log.info(`${c.cyan(this.id)} recording saved ${meta.id}`);
    this.emit("update");
    this.emit("recorded", meta);
    return meta;
  }

  async info(): Promise<SessionInfo> {
    const tabs = await this.listTabs().catch(() => []);
    const active = tabs.find((t) => t.active);
    return {
      id: this.id,
      profile: this.profile,
      ephemeral: this.ephemeral,
      headless: this.headless,
      isolation: this.isolation,
      url: active?.url ?? "",
      title: active?.title ?? "",
      createdAt: this.createdAt.toISOString(),
      tabs,
      recording: this.recorder ? { id: this.recorder.meta.id, startedAt: this.recorder.meta.startedAt } : null,
      network: this.network,
      downloads: this.downloads.length,
      watchers: [...this.watchers.values()],
      controller: this.controller?.name ?? null,
      controllerId: this.controller?.clientId ?? null,
      preview: !!this.lastFrame,
      settings: { ...this.settings },
      expiresAt: this.expiresAt?.toISOString() ?? null,
      memoryMB: this.memoryMB,
      cdpClients: this.cdpClients,
      console: this.consoleLog.length,
    };
  }

  run(action: string, args: Record<string, unknown>): Promise<ActionResult> {
    const task = this.queue.then(() => this.execute(action, args));
    this.queue = task.catch(() => {});
    return task;
  }

  private async execute(action: string, args: Record<string, unknown>): Promise<ActionResult> {
    if (this.closed) throw new Error(`Session ${this.id} is closed`);
    this.touch();
    const started = Date.now();
    const summary = summarize(args);
    try {
      await runHook("beforeAction", { session: this, action, args }, true);
      const result = await runAction(this, action, args);
      const ms = Date.now() - started;
      this.record({ action, summary, ok: true, ms });
      await runHook("afterAction", { session: this, action, args, result, ms });
      return result;
    } catch (err) {
      const message = cleanError(err);
      const ms = Date.now() - started;
      this.record({ action, summary, ok: false, ms, error: message });
      await runHook("afterAction", { session: this, action, args, error: message, ms });
      throw new Error(message);
    }
  }

  record(entry: Omit<ActionLogEntry, "ts" | "sessionId">) {
    const full: ActionLogEntry = { ts: new Date().toISOString(), sessionId: this.id, ...entry };
    this.logs.push(full);
    if (this.logs.length > 500) this.logs.shift();
    this.recorder?.event("action", { action: entry.action, summary: entry.summary, ok: entry.ok, ms: entry.ms, error: entry.error });
    const status = entry.ok ? c.green("ok") : c.red("fail");
    log.info(
      `${c.cyan(this.id)} ${c.bold(entry.action)} ${entry.summary} ${status} ${c.dim(`${entry.ms}ms`)}${
        entry.error ? ` ${c.red(entry.error.split("\n")[0])}` : ""
      }`,
    );
    this.emit("log", full);
  }

  async acquireScreencast() {
    this.screencastUsers++;
    if (this.screencastUsers === 1) await this.restartScreencast();
  }

  async releaseScreencast() {
    this.screencastUsers = Math.max(0, this.screencastUsers - 1);
    if (this.screencastUsers === 0) await this.stopScreencast();
  }

  private async stopScreencast() {
    const cdp = this.cdp;
    this.cdp = null;
    if (!cdp) return;
    try {
      await cdp.send("Page.stopScreencast");
      await cdp.detach();
    } catch {}
  }

  private async restartScreencast() {
    await this.stopScreencast();
    if (this.closed) return;
    const page = this.page;
    try {
      const cdp = await this.context.newCDPSession(page);
      this.cdp = cdp;
      cdp.on("Page.screencastFrame", (frame) => {
        cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {});
        if (this.cdp !== cdp) return;
        this.lastFrame = { data: frame.data, width: frame.metadata.deviceWidth, height: frame.metadata.deviceHeight };
        this.recorder?.frame(this.lastFrame);
        this.emit("frame", this.lastFrame);
      });
      const size = page.viewportSize() ?? { width: 1280, height: 800 };
      await cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: 70,
        maxWidth: size.width,
        maxHeight: size.height,
        everyNthFrame: 1,
      });
    } catch (err) {
      log.warn(`screencast failed for ${this.id}: ${cleanError(err)}`);
    }
  }

  async refreshMemory() {
    if (this.closed) return;
    this.memoryMB = this.launched.container
      ? await containerMemoryMB(this.launched.container)
      : this.launched.memoryMarker
        ? await processTreeMemoryMB(this.launched.memoryMarker)
        : null;
  }

  async close(reason: CloseReason = "stopped") {
    if (this.closed) return;
    this.closed = true;
    this.closeReason = reason;
    if (this.recorder) {
      const current = await Promise.race([
        Promise.all([this.page.url(), this.page.title()]).then(([url, title]) => ({ url, title })),
        new Promise<undefined>((r) => setTimeout(() => r(undefined), 1000)),
      ]).catch(() => undefined);
      const meta = this.recorder.stop(current);
      this.recorder = null;
      this.emit("recorded", meta);
    }
    await this.stopScreencast();
    try {
      await this.launched.dispose();
    } catch {}
    this.emit("closed");
  }
}

export type ManagerOptions = {
  headless?: boolean;
  isolation?: Isolation;
  allowLocalFiles?: boolean;
  containerRuntime?: string;
  maxSessions?: number;
  queueTimeoutMs?: number;
  idleTimeoutSec?: number;
  defaultTimeoutSec?: number;
  maxSessionMemoryMB?: number;
  defaultProxy?: string;
  stealth?: boolean;
};

export type SessionRecord = {
  id: string;
  info: SessionInfo;
  status: "RUNNING" | "COMPLETED" | "TIMED_OUT" | "ERROR";
  reason: CloseReason | null;
  startedAt: string;
  endedAt: string | null;
};

export class CapacityError extends Error {}

function parseProxy(proxy: ProxyConfig | string | null | undefined): ProxyConfig | null {
  if (!proxy) return null;
  if (typeof proxy !== "string") return proxy;
  const url = new URL(proxy.includes("://") ? proxy : `http://${proxy}`);
  const config: ProxyConfig = { server: `${url.protocol}//${url.host}` };
  if (url.username) config.username = decodeURIComponent(url.username);
  if (url.password) config.password = decodeURIComponent(url.password);
  return config;
}

export class SessionManager extends EventEmitter {
  readonly sessions = new Map<string, Session>();
  readonly history = new Map<string, SessionRecord>();
  readonly defaultHeadless: boolean;
  readonly defaultIsolation: Isolation;
  readonly allowLocalFiles: boolean;
  readonly containerRuntime?: string;
  readonly limits: { maxSessions: number; queueTimeoutMs: number; idleTimeoutSec: number; defaultTimeoutSec: number; maxSessionMemoryMB: number };
  private readonly defaultProxy?: string;
  private readonly defaultStealth: boolean;
  private pending = new Map<string, Promise<Session>>();
  private waiters: (() => void)[] = [];
  private timers: NodeJS.Timeout[] = [];

  constructor(opts: ManagerOptions = {}) {
    super();
    this.setMaxListeners(200);
    this.defaultHeadless = opts.headless ?? false;
    this.defaultIsolation = opts.isolation ?? "local";
    this.allowLocalFiles = opts.allowLocalFiles ?? true;
    this.containerRuntime = opts.containerRuntime;
    this.defaultProxy = opts.defaultProxy ?? process.env.BROWSERDOCK_PROXY;
    this.defaultStealth = opts.stealth ?? true;
    this.limits = {
      maxSessions: opts.maxSessions ?? Number(process.env.BROWSERDOCK_MAX_SESSIONS ?? 10),
      queueTimeoutMs: opts.queueTimeoutMs ?? 60_000,
      idleTimeoutSec: opts.idleTimeoutSec ?? 0,
      defaultTimeoutSec: opts.defaultTimeoutSec ?? 0,
      maxSessionMemoryMB: opts.maxSessionMemoryMB ?? 0,
    };
    sweepStaleTempDirs();
    const tick = Number(process.env.BROWSERDOCK_HOUSEKEEPING_MS ?? 5_000);
    this.timers.push(setInterval(() => void this.housekeeping(), tick));
    this.timers.push(setInterval(() => void this.sampleMemory(), tick * 2));
    for (const t of this.timers) t.unref();
  }

  get queued() {
    return this.waiters.length;
  }

  get(id: string): Session {
    const session = this.sessions.get(id);
    if (!session) throw new NotFoundError(`No session "${id}". Start one first or omit the session id to use "default".`);
    return session;
  }

  async getOrCreate(id: string, opts: SessionOptions = {}): Promise<Session> {
    const existing = this.sessions.get(id);
    if (existing) return existing;
    return this.create({ ...opts, id });
  }

  async create(opts: SessionOptions = {}): Promise<Session> {
    const id = opts.id ?? crypto.randomBytes(4).toString("hex");
    if (!SESSION_ID.test(id)) throw new Error(`Invalid session id "${id}". Use letters, digits, ".", "_" or "-".`);
    const inflight = this.pending.get(id);
    if (inflight) return inflight;
    if (this.sessions.has(id)) throw new Error(`Session "${id}" already exists`);
    const promise = (async () => {
      await this.acquireSlot();
      try {
        return await this.launch(id, opts);
      } catch (err) {
        this.releaseSlot();
        throw err;
      }
    })().finally(() => this.pending.delete(id));
    this.pending.set(id, promise);
    return promise;
  }

  private running() {
    return this.sessions.size + this.launching;
  }
  private launching = 0;

  private async acquireSlot() {
    if (this.running() < this.limits.maxSessions && !this.waiters.length) {
      this.launching++;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const waiter = () => {
        clearTimeout(timer);
        this.launching++;
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new CapacityError(`All ${this.limits.maxSessions} browser slots are busy. Try again later or raise --max-sessions.`));
      }, this.limits.queueTimeoutMs);
      this.waiters.push(waiter);
      this.emit("queue");
    });
  }

  private releaseSlot() {
    this.launching = Math.max(0, this.launching - 1);
    this.drainQueue();
  }

  private drainQueue() {
    while (this.waiters.length && this.running() < this.limits.maxSessions) this.waiters.shift()!();
    this.emit("queue");
  }

  resolveSettings(opts: SessionOptions): SessionSettings {
    const profile = opts.profile || null;
    if (profile !== null && !PROFILE_NAME.test(profile)) {
      throw new Error(`Invalid profile name "${profile}". Use letters, digits, ".", "_" or "-".`);
    }
    const isolation = opts.isolation ?? this.defaultIsolation;
    const proxy = parseProxy(opts.proxy === undefined ? this.defaultProxy : opts.proxy);
    const timeout = opts.timeout ?? (this.limits.defaultTimeoutSec || null);
    return {
      profile,
      persist: opts.persist ?? true,
      headless: isolation === "container" ? true : (opts.headless ?? this.defaultHeadless),
      isolation,
      viewport: opts.viewport ?? { width: 1280, height: 800 },
      proxy: proxy ? proxy.server : null,
      userAgent: opts.userAgent ?? null,
      locale: opts.locale ?? null,
      timezone: opts.timezone ?? null,
      geolocation: opts.geolocation ?? null,
      extensions: opts.extensions ?? [],
      stealth: opts.stealth ?? this.defaultStealth,
      os: opts.os ?? (isolation === "container" ? "linux" : hostOS()),
      ignoreHTTPSErrors: opts.ignoreHTTPSErrors ?? false,
      solveCaptchas: opts.solveCaptchas ?? false,
      captchaImageSelector: opts.captchaImageSelector ?? null,
      captchaInputSelector: opts.captchaInputSelector ?? null,
      timeout: timeout && timeout > 0 ? timeout : null,
      keepAlive: opts.keepAlive ?? true,
      metadata: opts.metadata ?? {},
      source: opts.source ?? "native",
      memoryLimitMB: opts.memoryLimitMB ?? (this.limits.maxSessionMemoryMB || null),
    };
  }

  private async launch(id: string, opts: SessionOptions): Promise<Session> {
    const settings = this.resolveSettings(opts);
    if (settings.profile !== null && settings.persist) {
      for (const s of this.sessions.values()) {
        if (s.profile === settings.profile && s.settings.persist) {
          throw new Error(`Profile "${settings.profile}" is already in use by session "${s.id}"`);
        }
      }
    }
    const spec: LaunchSpec = {
      id,
      profile: settings.profile,
      persist: settings.persist,
      headless: settings.headless,
      viewport: settings.viewport,
      proxy: parseProxy(opts.proxy === undefined ? this.defaultProxy : opts.proxy),
      userAgent: settings.userAgent,
      locale: settings.locale,
      timezone: settings.timezone,
      geolocation: settings.geolocation,
      extensions: settings.extensions,
      stealth: settings.stealth,
      os: settings.os,
      ignoreHTTPSErrors: settings.ignoreHTTPSErrors,
      containerRuntime: this.containerRuntime,
      memoryLimitMB: settings.memoryLimitMB ?? undefined,
    };
    const launched = settings.isolation === "container" ? await launchContainer(spec) : await launchLocal(spec);
    if (settings.memoryLimitMB && settings.isolation === "local") {
      log.info(c.dim(`${id}: memory watchdog at ${settings.memoryLimitMB} MB`));
    }

    const session = new Session(id, launched, settings, this.allowLocalFiles);
    try {
      await session.init();
      if (opts.blockAds || opts.allowedDomains?.length) {
        await session.setNetwork({ blockAds: !!opts.blockAds, allowedDomains: opts.allowedDomains ?? [] });
      }
    } catch (err) {
      await launched.dispose().catch(() => {});
      throw err;
    }
    this.sessions.set(id, session);
    this.launching = Math.max(0, this.launching - 1);
    for (const event of ["update", "log", "network", "downloads", "presence", "recorded", "console", "captcha", "cdp"]) {
      session.on(event, (payload) => this.emit(event, session, payload));
    }
    session.on("cdp", ({ clients }: { clients: number }) => {
      if (session.settings.keepAlive || clients > 0) return;
      setTimeout(() => {
        if (!session.closed && session.cdpClients === 0) {
          log.info(`${c.cyan(id)} client disconnected and keepAlive is off, closing`);
          void session.close("disconnected");
        }
      }, Number(process.env.BROWSERDOCK_DISCONNECT_GRACE_MS ?? 5000));
    });
    this.history.set(id, { id, info: await session.info(), status: "RUNNING", reason: null, startedAt: session.createdAt.toISOString(), endedAt: null });
    session.once("closed", () => {
      this.sessions.delete(id);
      const reason = session.closeReason ?? "stopped";
      const status = reason === "timeout" ? "TIMED_OUT" : reason === "memory" || reason === "crashed" ? "ERROR" : "COMPLETED";
      const record = this.history.get(id);
      if (record) {
        record.status = status;
        record.reason = reason;
        record.endedAt = new Date().toISOString();
      }
      this.trimHistory();
      log.info(`${c.cyan(id)} session closed ${c.dim(`(${reason})`)}`);
      this.emit("closed", session);
      void runHook("sessionClosed", session);
      this.drainQueue();
    });
    log.info(
      `${c.cyan(id)} session started ${c.dim(
        `(${settings.profile ? `profile "${settings.profile}"` : "ephemeral"}, ${settings.headless ? "headless" : "headed"}, ${launched.label}${
          settings.timeout ? `, ${settings.timeout}s timeout` : ""
        })`,
      )}`,
    );
    this.emit("created", session);
    await runHook("sessionCreated", session);
    if (opts.record) await session.startRecording();
    return session;
  }

  private trimHistory() {
    const ended = [...this.history.values()].filter((r) => r.endedAt);
    for (const r of ended.slice(0, Math.max(0, ended.length - 500))) this.history.delete(r.id);
  }

  async updateHistory(id: string) {
    const session = this.sessions.get(id);
    const record = this.history.get(id);
    if (session && record) record.info = await session.info();
  }

  private async housekeeping() {
    const now = Date.now();
    for (const session of [...this.sessions.values()]) {
      if (session.expiresAt && now >= session.expiresAt.getTime()) {
        log.info(`${c.cyan(session.id)} reached its ${session.settings.timeout}s timeout`);
        void session.close("timeout");
        continue;
      }
      const idleLimit = this.limits.idleTimeoutSec;
      if (idleLimit > 0 && session.watchers.size === 0 && session.cdpClients === 0 && now - session.lastActivity > idleLimit * 1000) {
        log.info(`${c.cyan(session.id)} idle for ${idleLimit}s, closing`);
        void session.close("idle");
      }
    }
  }

  private async sampleMemory() {
    await Promise.all(
      [...this.sessions.values()].map(async (session) => {
        await session.refreshMemory();
        const limit = session.settings.memoryLimitMB;
        if (limit && session.isolation === "local" && session.memoryMB && session.memoryMB > limit) {
          log.warn(`${session.id} uses ${session.memoryMB} MB, over its ${limit} MB limit; closing it`);
          await session.close("memory");
        }
      }),
    );
  }

  async close(id: string, reason: CloseReason = "stopped") {
    await this.get(id).close(reason);
  }

  async closeAll() {
    for (const t of this.timers) clearInterval(t);
    await Promise.all([...this.sessions.values()].map((s) => s.close("shutdown")));
    await closeRenderer().catch(() => {});
  }

  async list(): Promise<SessionInfo[]> {
    return Promise.all([...this.sessions.values()].map((s) => s.info()));
  }

  listProfiles(): { name: string; inUse: string | null; size: number; modifiedAt: string }[] {
    try {
      return fs
        .readdirSync(PROFILES_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const dir = path.join(PROFILES_DIR, d.name);
          const user = [...this.sessions.values()].find((s) => s.profile === d.name);
          return { name: d.name, inUse: user?.id ?? null, size: dirSize(dir), modifiedAt: fs.statSync(dir).mtime.toISOString() };
        });
    } catch {
      return [];
    }
  }

  deleteProfile(name: string) {
    if (!PROFILE_NAME.test(name)) throw new Error("Invalid profile name");
    const user = [...this.sessions.values()].find((s) => s.profile === name);
    if (user) throw new Error(`Profile "${name}" is in use by session "${user.id}". Stop it first.`);
    const dir = path.join(PROFILES_DIR, name);
    if (!fs.existsSync(dir)) throw new NotFoundError(`No profile "${name}"`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

export class NotFoundError extends Error {}

function dirSize(dir: string, depth = 0): number {
  if (depth > 6) return 0;
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirSize(p, depth + 1);
      else if (entry.isFile()) total += fs.statSync(p).size;
    }
  } catch {}
  return total;
}

function sweepStaleTempDirs() {
  const tmp = os.tmpdir();
  let entries: string[];
  try {
    entries = fs.readdirSync(tmp).filter((name) => name.startsWith("browserdock-"));
  } catch {
    return;
  }
  for (const name of entries) {
    const dir = path.join(tmp, name);
    let owner: number | null = null;
    try {
      owner = Number(fs.readlinkSync(path.join(dir, "SingletonLock")).split("-").pop());
    } catch {}
    if (owner && isAlive(owner)) continue;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function summarize(args: Record<string, unknown>) {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (value === undefined || key === "session_id") continue;
    let text = JSON.stringify(value);
    if (key === "text" && typeof value === "string" && /password|secret/i.test(String(args.target ?? ""))) {
      text = '"•••"';
    }
    if (text.length > 80) text = text.slice(0, 77) + '..."';
    parts.push(`${key}=${text}`);
  }
  return parts.join(" ");
}

export function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\nCall log:")[0]
    .trim();
}
