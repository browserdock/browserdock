import fs from "node:fs";
import path from "node:path";
import type http from "node:http";
import { CapacityError, NotFoundError, type Session, type SessionManager, type SessionOptions, type SessionRecord } from "./session.js";
import type { ConfigStore } from "./config.js";
import { createContextRecord, createExtension, deleteExtension, getContextRecord, getExtension } from "./extensions.js";
import { parseMultipart } from "./multipart.js";
import { createZip } from "./zip.js";
import { getRecording, listRecordings } from "./recorder.js";
import { recordingVideo } from "./video.js";
import { webFetch, webSearch } from "./web.js";
import { DOWNLOADS_DIR, UPLOADS_DIR } from "./paths.js";
import type { StealthOS } from "./stealth.js";

export const PROJECT_ID = "default";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type V1Context = {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  parts: string[];
  url: URL;
  manager: SessionManager;
  config: ConfigStore;
  principalName: string;
  canAct: boolean;
  base: string;
  readJson: () => Promise<any>;
  readBody: (limit?: number) => Promise<Buffer>;
  send: (status: number, body: unknown, headers?: Record<string, string>) => void;
  shareUrl: (sessionId: string) => string;
};

export function connectUrlFor(base: string, session: Session) {
  return `${base.replace(/^http/, "ws")}/cdp/${encodeURIComponent(session.id)}?signingKey=${session.signingKey}`;
}

function bbSession(record: SessionRecord, live?: Session) {
  const info = record.info;
  const created = record.startedAt;
  const expires = live?.expiresAt?.toISOString() ?? (info.settings.timeout ? new Date(Date.parse(created) + info.settings.timeout * 1000).toISOString() : null);
  return {
    id: record.id,
    createdAt: created,
    updatedAt: record.endedAt ?? new Date().toISOString(),
    projectId: PROJECT_ID,
    startedAt: created,
    endedAt: record.endedAt ?? undefined,
    expiresAt: expires ?? new Date(Date.parse(created) + 6 * 3600_000).toISOString(),
    status: record.status,
    proxyBytes: 0,
    memoryUsage: live?.memoryMB != null ? live.memoryMB * 1024 * 1024 : undefined,
    keepAlive: info.settings.keepAlive,
    contextId: info.settings.profile ?? undefined,
    size: "regular",
    userMetadata: info.settings.metadata,
  };
}

function matchesQuery(metadata: Record<string, unknown>, q: string | null) {
  if (!q) return true;
  const clauses = [...q.matchAll(/user_metadata((?:\['[^']+'\])+):'([^']*)'/g)];
  if (!clauses.length) return true;
  return clauses.every(([, pathPart, value]) => {
    const keys = [...pathPart.matchAll(/\['([^']+)'\]/g)].map((m) => m[1]);
    let cur: unknown = metadata;
    for (const k of keys) cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined;
    return String(cur) === value;
  });
}

function sessionOptions(body: any, manager: SessionManager): SessionOptions {
  const settings = body.browserSettings ?? {};
  const ctx = settings.context;
  if (ctx?.id && !getContextRecord(ctx.id)) throw new ApiError(404, `Context ${ctx.id} not found`);
  const extensionId = settings.extensionId ?? body.extensionId;
  if (extensionId && !getExtension(extensionId)) throw new ApiError(404, `Extension ${extensionId} not found`);

  let proxy: SessionOptions["proxy"];
  if (body.proxies === true) {
    if (!process.env.BROWSERDOCK_PROXY) throw new ApiError(400, "proxies: true needs a default proxy. Set BROWSERDOCK_PROXY on the server.");
    proxy = process.env.BROWSERDOCK_PROXY;
  } else if (Array.isArray(body.proxies)) {
    const chosen = body.proxies.find((p: any) => p?.type !== "none");
    if (!chosen) proxy = null;
    else if (chosen.type === "external") {
      if (!chosen.server) throw new ApiError(400, "External proxies need a server");
      proxy = { server: chosen.server, username: chosen.username, password: chosen.password };
    } else {
      if (!process.env.BROWSERDOCK_PROXY) throw new ApiError(400, "Managed proxies need BROWSERDOCK_PROXY set on the server, or pass an external proxy.");
      proxy = process.env.BROWSERDOCK_PROXY;
    }
  } else if (body.proxies === false) proxy = null;

  const os: StealthOS | undefined = ["mac", "windows", "linux"].includes(settings.os) ? settings.os : undefined;
  const timeout = body.timeout ?? body.api_timeout;
  if (timeout !== undefined && (typeof timeout !== "number" || timeout < 60 || timeout > 21600)) {
    throw new ApiError(400, "timeout must be between 60 and 21600 seconds");
  }
  const viewport = settings.viewport?.width && settings.viewport?.height ? { width: settings.viewport.width, height: settings.viewport.height } : undefined;
  return {
    profile: ctx?.id,
    persist: ctx?.id ? !!ctx.persist : undefined,
    headless: settings.headless ?? true,
    isolation: settings.isolation ?? body.isolation ?? manager.defaultIsolation,
    viewport,
    record: settings.recordSession !== false,
    proxy,
    extensions: extensionId ? [extensionId] : undefined,
    stealth: true,
    os,
    blockAds: !!settings.blockAds,
    allowedDomains: Array.isArray(settings.allowedDomains) ? settings.allowedDomains : undefined,
    ignoreHTTPSErrors: !!settings.ignoreCertificateErrors,
    solveCaptchas: settings.solveCaptchas !== false,
    captchaImageSelector: settings.captchaImageSelector,
    captchaInputSelector: settings.captchaInputSelector,
    userAgent: settings.userAgent,
    locale: settings.locale,
    timezone: settings.timezone,
    geolocation: settings.geolocation,
    timeout: timeout ?? 300,
    keepAlive: !!body.keepAlive,
    metadata: { ...(body.userMetadata ?? {}), ...(Array.isArray(body.labels) ? { labels: body.labels } : {}) },
    source: "browserbase",
  };
}

async function recordFor(manager: SessionManager, id: string) {
  await manager.updateHistory(id);
  const record = manager.history.get(id);
  if (!record) throw new ApiError(404, `Session ${id} not found`);
  return record;
}

export async function handleV1(ctx: V1Context): Promise<void> {
  const { req, parts, manager, send } = ctx;
  const method = req.method ?? "GET";
  const [, resource, id, sub, subId] = parts;
  const requireAct = () => {
    if (!ctx.canAct) throw new ApiError(403, "This API key can only read");
  };

  if (resource === "sessions") {
    if (!id && method === "POST") {
      requireAct();
      const body = await ctx.readJson();
      const opts = sessionOptions(body, manager);
      let session: Session;
      try {
        session = await manager.create(opts);
      } catch (err) {
        if (err instanceof CapacityError) throw new ApiError(429, err.message);
        throw err;
      }
      const record = await recordFor(manager, session.id);
      return send(201, {
        ...bbSession(record, session),
        connectUrl: connectUrlFor(ctx.base, session),
        seleniumRemoteUrl: `${ctx.base}/webdriver/${encodeURIComponent(session.id)}`,
        signingKey: session.signingKey,
      });
    }
    if (!id && method === "GET") {
      const status = ctx.url.searchParams.get("status");
      const q = ctx.url.searchParams.get("q");
      for (const sid of manager.sessions.keys()) await manager.updateHistory(sid);
      const list = [...manager.history.values()]
        .filter((r) => !status || r.status === status)
        .filter((r) => matchesQuery(r.info.settings.metadata, q))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
        .map((r) => bbSession(r, manager.sessions.get(r.id)));
      return send(200, list);
    }
    if (id && !sub && method === "GET") {
      const live = manager.sessions.get(id);
      const body = bbSession(await recordFor(manager, id), live);
      return send(200, live ? { ...body, connectUrl: connectUrlFor(ctx.base, live), seleniumRemoteUrl: `${ctx.base}/webdriver/${encodeURIComponent(id)}`, signingKey: live.signingKey } : body);
    }
    if (id && !sub && method === "POST") {
      requireAct();
      const body = await ctx.readJson();
      const live = manager.sessions.get(id);
      if (body.status === "REQUEST_RELEASE" && live) await live.close("released");
      if (body.userMetadata && live) Object.assign(live.settings.metadata, body.userMetadata);
      return send(200, bbSession(await recordFor(manager, id), manager.sessions.get(id)));
    }
    if (id && sub === "labels" && method === "PUT") {
      requireAct();
      const body = await ctx.readJson();
      const live = manager.sessions.get(id);
      if (!live) throw new ApiError(404, `Session ${id} is not running`);
      live.settings.metadata.labels = body.labels ?? [];
      return send(200, { labels: live.settings.metadata.labels });
    }
    if (id && sub === "debug" && method === "GET") {
      const live = manager.sessions.get(id);
      if (!live) throw new ApiError(404, `Session ${id} is not running`);
      const view = ctx.shareUrl(id);
      const tabs = await live.listTabs();
      return send(200, {
        debuggerFullscreenUrl: view,
        debuggerUrl: view,
        wsUrl: connectUrlFor(ctx.base, live),
        pages: tabs.map((t) => ({ id: t.id, url: t.url, title: t.title, faviconUrl: "", debuggerUrl: view, debuggerFullscreenUrl: view })),
      });
    }
    if (id && sub === "logs" && method === "GET") {
      const live = manager.sessions.get(id);
      if (!live && !manager.history.has(id)) throw new ApiError(404, `Session ${id} not found`);
      if (!live) return send(200, []);
      const consoleEntries = live.consoleLog.map((e) => {
        const ts = Date.parse(e.ts);
        return {
          method: "Runtime.consoleAPICalled",
          pageId: Number(e.tab.replace(/\D/g, "")) || 0,
          sessionId: id,
          timestamp: ts,
          request: { timestamp: ts, params: { type: e.type, args: [{ type: "string", value: e.text }], url: e.url }, rawBody: "" },
        };
      });
      return send(200, [...live.cdpLog, ...consoleEntries].sort((a, b) => a.timestamp - b.timestamp));
    }
    if (id && sub === "recording" && method === "GET") {
      const recs = listRecordings().filter((r) => r.sessionId === id);
      const events = recs.flatMap((r) => {
        const rec = getRecording(r.id);
        const start = Date.parse(r.startedAt);
        return (rec?.events ?? []).map((e) => ({ type: e.type, timestamp: start + e.t, data: e }));
      });
      return send(200, events);
    }
    if (id && sub === "replays" && method === "GET") {
      const recs = listRecordings().filter((r) => r.sessionId === id && r.endedAt);
      if (!subId) {
        return send(200, {
          pageCount: recs.length,
          pages: recs.map((r) => ({
            pageId: r.id,
            url: r.url,
            startTimeMs: Date.parse(r.startedAt),
            endTimeMs: Date.parse(r.startedAt) + r.durationMs,
          })),
        });
      }
      if (!recs.some((r) => r.id === subId)) throw new ApiError(404, `Replay ${subId} not found`);
      const file = await recordingVideo(subId).catch((err) => {
        throw new ApiError(err.status ?? 500, err.message);
      });
      ctx.res.writeHead(200, { "content-type": "video/mp4", "content-length": String(fs.statSync(file).size) });
      fs.createReadStream(file).pipe(ctx.res);
      return;
    }
    if (id && sub === "downloads" && method === "GET") {
      if (!manager.history.has(id) && !manager.sessions.has(id)) throw new ApiError(404, `Session ${id} not found`);
      const dir = path.join(DOWNLOADS_DIR, id);
      const files = fs.existsSync(dir)
        ? fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isFile()).map((n) => ({ name: n, data: fs.readFileSync(path.join(dir, n)) }))
        : [];
      const zip = createZip(files);
      ctx.res.writeHead(200, { "content-type": "application/zip", "content-length": String(zip.length) });
      ctx.res.end(zip);
      return;
    }
    if (id && sub === "uploads" && method === "POST") {
      requireAct();
      const live = manager.sessions.get(id);
      if (!live) throw new ApiError(404, `Session ${id} is not running`);
      const body = await ctx.readBody(200 * 1024 * 1024);
      const file = parseMultipart(body, String(req.headers["content-type"] ?? "")).find((p) => p.filename);
      if (!file) throw new ApiError(400, "Send the file as multipart/form-data in a field named file");
      const name = path.basename(file.filename!) || "upload";
      const dir = path.join(UPLOADS_DIR, id);
      fs.mkdirSync(dir, { recursive: true });
      const target = path.join(dir, name);
      fs.writeFileSync(target, file.data);
      return send(200, { message: `File uploaded successfully. Use it with setInputFiles("${target}") or the upload action.`, path: target, name });
    }
  }

  if (resource === "contexts") {
    if (!id && method === "POST") {
      requireAct();
      const body = await ctx.readJson();
      const record = createContextRecord(body.name);
      return send(201, { id: record.id, uploadUrl: null, publicKey: "", cipherAlgorithm: "", initializationVectorSize: 0 });
    }
    const record = id ? getContextRecord(id) : null;
    if (!record) throw new ApiError(404, `Context ${id} not found`);
    if (method === "GET") return send(200, { ...record, projectId: PROJECT_ID });
    if (method === "PUT") return send(200, { id: record.id, uploadUrl: null, publicKey: "", cipherAlgorithm: "", initializationVectorSize: 0 });
    if (method === "DELETE") {
      requireAct();
      manager.deleteProfile(id);
      ctx.res.writeHead(204);
      ctx.res.end();
      return;
    }
  }

  if (resource === "extensions") {
    if (!id && method === "POST") {
      requireAct();
      const body = await ctx.readBody(100 * 1024 * 1024);
      const file = parseMultipart(body, String(req.headers["content-type"] ?? "")).find((p) => p.filename);
      if (!file) throw new ApiError(400, "Send the extension zip as multipart/form-data in a field named file");
      try {
        const record = createExtension(file.data, file.filename!);
        return send(200, { id: record.id, createdAt: record.createdAt, updatedAt: record.updatedAt, fileName: record.fileName, projectId: PROJECT_ID });
      } catch (err) {
        throw new ApiError(400, (err as Error).message);
      }
    }
    const ext = id ? getExtension(id) : null;
    if (!ext) throw new ApiError(404, `Extension ${id} not found`);
    if (method === "GET") return send(200, { id: ext.id, createdAt: ext.createdAt, updatedAt: ext.updatedAt, fileName: ext.fileName, projectId: PROJECT_ID });
    if (method === "DELETE") {
      requireAct();
      deleteExtension(id);
      ctx.res.writeHead(204);
      ctx.res.end();
      return;
    }
  }

  if (resource === "projects") {
    const project = {
      id: PROJECT_ID,
      name: "browserdock",
      ownerId: ctx.principalName,
      concurrency: manager.limits.maxSessions,
      defaultTimeout: manager.limits.defaultTimeoutSec || 300,
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (!id && method === "GET") return send(200, [project]);
    if (id !== PROJECT_ID) throw new ApiError(404, `Project ${id} not found`);
    if (!sub && method === "GET") return send(200, project);
    if (sub === "usage" && method === "GET") {
      let ms = 0;
      for (const r of manager.history.values()) ms += (r.endedAt ? Date.parse(r.endedAt) : Date.now()) - Date.parse(r.startedAt);
      return send(200, { browserMinutes: Math.ceil(ms / 60_000), proxyBytes: 0 });
    }
  }

  if (resource === "fetch" && method === "POST") {
    requireAct();
    const body = await ctx.readJson();
    if (!body.url) throw new ApiError(400, "url is required");
    try {
      return send(200, await webFetch(body));
    } catch (err) {
      throw new ApiError(422, (err as Error).message);
    }
  }

  if (resource === "search" && method === "POST") {
    requireAct();
    const body = await ctx.readJson();
    if (!body.query) throw new ApiError(400, "query is required");
    try {
      return send(200, await webSearch(body));
    } catch (err) {
      throw new ApiError(502, (err as Error).message);
    }
  }

  throw new ApiError(404, `Not supported: ${method} /${parts.join("/")}`);
}

export { NotFoundError };
