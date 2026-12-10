import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isAction, listActions } from "./actions.js";
import { LocalBackend } from "./backend.js";
import { createMcpServer } from "./mcp.js";
import { CapacityError, NotFoundError, cleanError, type Session, type SessionManager } from "./session.js";
import { ConfigStore, type Role } from "./config.js";
import { deleteRecording, getRecording, listRecordings, recordingFramePath } from "./recorder.js";
import { loadedPlugins } from "./plugins.js";
import { dockerAvailable } from "./isolation.js";
import { UPLOADS_DIR, VERSION } from "./paths.js";
import { ApiError, connectUrlFor, handleV1 } from "./bbapi.js";
import { cdpHttp, proxyCdpUpgrade } from "./cdp-proxy.js";
import { proxyWebDriver } from "./webdriver.js";
import { ffmpegPath, recordingVideo } from "./video.js";
import { captchaConfigFromEnv } from "./captcha.js";
import { searchProvider } from "./web.js";
import { listExtensions } from "./extensions.js";
import { log } from "./log.js";

const UI_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "ui");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

type Principal = {
  kind: "local" | "token" | "share";
  name: string;
  role: Role;
  sessionId?: string;
  control?: boolean;
};

type ClientMessage =
  | { type: "watch"; sessionId: string | null }
  | { type: "control"; take: boolean }
  | { type: "mouse"; event: "down" | "up" | "move"; x: number; y: number; button?: "left" | "right" | "middle"; clickCount?: number }
  | { type: "wheel"; dx: number; dy: number; x: number; y: number }
  | { type: "key"; key: string; text?: string }
  | { type: "navigate"; url: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function parseCookies(req: http.IncomingMessage) {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function send(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}) {
  res.writeHead(status, { "content-type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req: http.IncomingMessage, limit = 1_000_000): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, "Request body too large");
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: http.IncomingMessage): Promise<any> {
  const raw = (await readBody(req)).toString("utf8");
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Request body must be JSON");
  }
}

export type DaemonOptions = {
  port: number;
  host: string;
  auth?: boolean;
  publicUrl?: string;
  config?: ConfigStore;
};

export async function startDaemon(manager: SessionManager, opts: DaemonOptions) {
  const config = opts.config ?? new ConfigStore();
  const authRequired = !!opts.auth;
  const displayHost = opts.host === "0.0.0.0" || opts.host === "::" ? "127.0.0.1" : opts.host;
  const viewerUrl = (opts.publicUrl ?? `http://${displayHost}:${opts.port}`).replace(/\/+$/, "") + "/";
  const backend = new LocalBackend(manager, viewerUrl);

  function authenticate(req: http.IncomingMessage, url: URL): Principal | null {
    const cookies = parseCookies(req);
    if (!authRequired) {
      const host = (req.headers.host ?? "").replace(/:\d+$/, "");
      if (!LOCAL_HOSTS.has(host)) return null;
      const origin = req.headers.origin;
      if (origin) {
        try {
          if (!LOCAL_HOSTS.has(new URL(origin).hostname.replace(/^\[|\]$/g, ""))) return null;
        } catch {
          return null;
        }
      }
      return { kind: "local", name: "local", role: "admin" };
    }
    const origin = req.headers.origin;
    if (origin && req.method !== "GET" && req.method !== "HEAD") {
      try {
        if (new URL(origin).host !== req.headers.host) return null;
      } catch {
        return null;
      }
    }
    const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    const bbKey = req.headers["x-bb-api-key"];
    const raw = bearer ?? (typeof bbKey === "string" ? bbKey : undefined) ?? cookies.bd_auth ?? url.searchParams.get("token") ?? undefined;
    if (raw) {
      const token = config.verifyToken(raw);
      if (token) return { kind: "token", name: token.name, role: token.role };
    }
    if (cookies.bd_share) {
      const share = config.verifyShare(cookies.bd_share);
      if (share) {
        return {
          kind: "share",
          name: `guest (${share.control ? "control" : "view"} link)`,
          role: share.control ? "operator" : "viewer",
          sessionId: share.sessionId,
          control: share.control,
        };
      }
    }
    return null;
  }

  const canSee = (p: Principal, sessionId: string) => !p.sessionId || p.sessionId === sessionId;
  function requireRole(p: Principal, role: Role, sessionId?: string) {
    const rank = { viewer: 0, operator: 1, admin: 2 };
    if (rank[p.role] < rank[role]) throw new HttpError(403, `This needs the ${role} role`);
    if (p.sessionId && sessionId !== p.sessionId) throw new HttpError(403, "This link only gives access to one session");
  }

  async function visibleSessions(p: Principal) {
    return (await manager.list()).filter((s) => canSee(p, s.id));
  }

  function serveStatic(res: http.ServerResponse, pathname: string) {
    const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
    const file = path.join(UI_DIR, rel);
    if (!file.startsWith(UI_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
    res.writeHead(200, { "content-type": MIME[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-cache" });
    fs.createReadStream(file).pipe(res);
    return true;
  }

  const secureCookie = (opts.publicUrl ?? "").startsWith("https:") ? "; Secure" : "";

  const publicBase = (req: http.IncomingMessage) => {
    if (opts.publicUrl) return opts.publicUrl.replace(/\/+$/, "");
    const proto = String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0].trim();
    return `${proto}://${req.headers.host ?? `127.0.0.1:${opts.port}`}`;
  };

  const signingKeyOk = (session: Session | undefined, key: string | null | undefined) =>
    !!session && !!key && key.length === session.signingKey.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(session.signingKey));

  const embedUrl = (req: http.IncomingMessage, sessionId: string) => {
    if (!authRequired) return `${publicBase(req)}/#/embed/${encodeURIComponent(sessionId)}`;
    const share = config.createShare(sessionId, true, "api", 1);
    return `${publicBase(req)}/share/${share.token}?embed=1`;
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    try {
      if (req.method === "GET" && parts[0] === "share" && parts[1]) {
        const share = config.verifyShare(parts[1]);
        if (!share) return send(res, 404, { error: "This share link is invalid or has expired" });
        res.writeHead(302, {
          location: `/#/${url.searchParams.get("embed") ? "embed" : "live"}/${encodeURIComponent(share.sessionId)}`,
          "set-cookie": `bd_share=${encodeURIComponent(parts[1])}; Path=/; HttpOnly; SameSite=Lax${secureCookie}`,
        });
        return res.end();
      }

      if (parts[0] === "cdp" && parts[1]) {
        const session = manager.sessions.get(parts[1]);
        const principal = authenticate(req, url);
        if (!session) return send(res, 404, { error: `No session "${parts[1]}"` });
        const allowed = signingKeyOk(session, url.searchParams.get("signingKey")) ||
          (!!principal && principal.role !== "viewer" && (!principal.sessionId || principal.sessionId === session.id));
        if (!allowed) return send(res, 401, { error: "Pass the session's signingKey" });
        const rest = parts.slice(2).join("/");
        if (!/^json(\/(version|list))?\/?$/.test(rest)) return send(res, 404, { error: "Use /json/version or /json/list, or connect with a WebSocket" });
        const key = url.searchParams.get("signingKey") ?? session.signingKey;
        const wsBase = publicBase(req).replace(/^http/, "ws");
        return send(res, 200, await cdpHttp(session, rest, (p) => `${wsBase}/cdp/${encodeURIComponent(session.id)}${p}?signingKey=${key}`));
      }

      if (parts[0] === "webdriver") {
        const principal = authenticate(req, url);
        const headerKey = req.headers["x-bb-signing-key"];
        let session: Session | undefined;
        let rest: string;
        if (typeof headerKey === "string" && parts[1] && !manager.sessions.has(parts[1])) {
          session = [...manager.sessions.values()].find((s) => signingKeyOk(s, headerKey));
          rest = parts.slice(1).join("/");
        } else {
          session = manager.sessions.get(parts[1] ?? "");
          const pathKey = parts[2];
          if (session && signingKeyOk(session, pathKey)) rest = parts.slice(3).join("/");
          else {
            rest = parts.slice(2).join("/");
            const ok = signingKeyOk(session, typeof headerKey === "string" ? headerKey : null) ||
              (!!principal && principal.role !== "viewer" && (!principal.sessionId || principal.sessionId === session?.id));
            if (!ok) return send(res, 401, { value: { error: "invalid session id", message: "Unauthorized" } });
          }
        }
        if (!session) return send(res, 404, { value: { error: "invalid session id", message: "No such browserdock session" } });
        return await proxyWebDriver(req, res, session, rest, await readBody(req, 50 * 1024 * 1024));
      }

      if (req.method === "GET" && parts[0] !== "api" && parts[0] !== "mcp" && parts[0] !== "v1") {
        if (!authRequired) {
          const host = (req.headers.host ?? "").replace(/:\d+$/, "");
          if (!LOCAL_HOSTS.has(host)) return send(res, 403, { error: "Forbidden host" });
        }
        if (serveStatic(res, url.pathname)) return;
        return send(res, 404, { error: "Not found" });
      }

      if (parts[0] === "api" && parts[1] === "health") {
        return send(res, 200, { name: "browserdock", version: VERSION, ok: true, auth: authRequired });
      }

      if (parts[0] === "api" && parts[1] === "login" && req.method === "POST") {
        const { token } = await readJson(req);
        const record = typeof token === "string" ? config.verifyToken(token) : null;
        if (!record) return send(res, 401, { error: "That token isn't valid" });
        return send(
          res,
          200,
          { name: record.name, role: record.role },
          { "set-cookie": `bd_auth=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secureCookie}` },
        );
      }
      if (parts[0] === "api" && parts[1] === "logout" && req.method === "POST") {
        return send(res, 200, { ok: true }, {
          "set-cookie": [`bd_auth=; Path=/; Max-Age=0`, `bd_share=; Path=/; Max-Age=0`],
        });
      }

      const principal = authenticate(req, url);
      if (!principal) {
        return send(res, authRequired ? 401 : 403, { error: authRequired ? "Sign in with an access token" : "Forbidden host or origin" });
      }

      if (parts[0] === "v1") {
        if (principal.kind === "share") throw new HttpError(403, "Share links can't use the API");
        try {
          await handleV1({
            req,
            res,
            parts,
            url,
            manager,
            config,
            principalName: principal.name,
            canAct: principal.role !== "viewer",
            base: publicBase(req),
            readJson: () => readJson(req),
            readBody: (limit) => readBody(req, limit),
            send: (status, body, headers) => send(res, status, body, headers),
            shareUrl: (sessionId) => embedUrl(req, sessionId),
          });
        } catch (err) {
          if (err instanceof ApiError) return send(res, err.status, { statusCode: err.status, error: err.message, message: err.message });
          throw err;
        }
        return;
      }

      if (parts[0] === "mcp") {
        if (req.method !== "POST") return send(res, 405, { error: "Use POST for the stateless MCP endpoint" });
        requireRole(principal, "operator");
        const body = await readJson(req);
        const mcp = createMcpServer(backend);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        await transport.handleRequest(req, res, body);
        return;
      }

      if (parts[0] !== "api") return send(res, 404, { error: "Not found" });
      const [, resource, id, sub, subId] = parts;
      const method = req.method ?? "GET";

      if (resource === "me") return send(res, 200, principal);

      if (resource === "info" && method === "GET") {
        return send(res, 200, {
          version: VERSION,
          auth: authRequired,
          viewerUrl,
          mcpUrl: `${viewerUrl}mcp`,
          docker: principal.sessionId ? null : await dockerAvailable(),
          defaultIsolation: manager.defaultIsolation,
          limits: { ...manager.limits, running: manager.sessions.size, queued: manager.queued },
          captcha: captchaConfigFromEnv()?.provider ?? null,
          search: searchProvider(),
          ffmpeg: !!(await ffmpegPath()),
          proxy: !!process.env.BROWSERDOCK_PROXY,
          extensions: principal.sessionId ? [] : listExtensions(),
          browserbaseUrl: publicBase(req),
          actions: listActions().map(([name, def]) => ({ name, source: def.source, description: def.description })),
          plugins: loadedPlugins,
        });
      }

      if (resource === "profiles") {
        if (principal.sessionId) throw new HttpError(403, "Not available with a share link");
        if (!id && method === "GET") return send(res, 200, manager.listProfiles());
        if (id && method === "DELETE") {
          requireRole(principal, "operator");
          manager.deleteProfile(id);
          return send(res, 200, { ok: true });
        }
      }

      if (resource === "recordings") {
        const recordings = listRecordings().filter((r) => canSee(principal, r.sessionId));
        if (!id && method === "GET") return send(res, 200, recordings);
        const rec = id ? getRecording(id) : null;
        if (!rec || !canSee(principal, rec.meta.sessionId)) throw new NotFoundError(`No recording "${id}"`);
        if (!sub && method === "GET") return send(res, 200, rec);
        if (!sub && method === "DELETE") {
          requireRole(principal, "operator");
          deleteRecording(id);
          return send(res, 200, { ok: true });
        }
        if (sub === "video.mp4" && method === "GET") {
          try {
            const file = await recordingVideo(id);
            res.writeHead(200, {
              "content-type": "video/mp4",
              "content-length": String(fs.statSync(file).size),
              "content-disposition": `attachment; filename="browserdock-${id}.mp4"`,
            });
            return fs.createReadStream(file).pipe(res);
          } catch (err) {
            throw new HttpError((err as { status?: number }).status ?? 500, (err as Error).message);
          }
        }
        if (sub === "frames" && method === "GET") {
          const file = recordingFramePath(id, Number(subId));
          if (!file) throw new NotFoundError("No such frame");
          res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "public, max-age=31536000, immutable" });
          return fs.createReadStream(file).pipe(res);
        }
      }

      if (resource === "tokens") {
        requireRole(principal, "admin");
        if (!id && method === "GET") return send(res, 200, config.listTokens());
        if (!id && method === "POST") {
          const body = await readJson(req);
          return send(res, 201, config.createToken(String(body.name ?? ""), body.role ?? "operator"));
        }
        if (id && method === "DELETE") {
          config.revokeToken(id);
          return send(res, 200, { ok: true });
        }
      }

      if (resource === "shares") {
        if (!id && method === "GET") {
          requireRole(principal, "operator");
          return send(res, 200, config.listShares().filter((s) => canSee(principal, s.sessionId)));
        }
        if (!id && method === "POST") {
          const body = await readJson(req);
          const sessionId = String(body.sessionId ?? "");
          requireRole(principal, "operator", principal.sessionId ? sessionId : undefined);
          if (principal.kind === "share") throw new HttpError(403, "Share links can't create more share links");
          manager.get(sessionId);
          const share = config.createShare(sessionId, !!body.control, principal.name, body.ttlHours ?? 24);
          return send(res, 201, { ...share, url: `${viewerUrl}share/${share.token}` });
        }
        if (id && method === "DELETE") {
          requireRole(principal, "operator");
          config.revokeShare(id);
          return send(res, 200, { ok: true });
        }
      }

      if (resource === "sessions") {
        if (!id) {
          if (method === "GET") return send(res, 200, await visibleSessions(principal));
          if (method === "POST") {
            requireRole(principal, "operator");
            if (principal.sessionId) throw new HttpError(403, "Share links can't start sessions");
            return send(res, 201, await backend.createSession(await readJson(req)));
          }
        } else {
          if (!canSee(principal, id)) throw new NotFoundError(`No session "${id}"`);
          if (!sub) {
            if (method === "GET") return send(res, 200, await manager.get(id).info());
            if (method === "PUT") {
              requireRole(principal, "operator", id);
              return send(res, 200, await backend.ensureSession(id, await readJson(req)));
            }
            if (method === "DELETE") {
              requireRole(principal, "operator", id);
              await manager.close(id);
              return send(res, 200, { ok: true });
            }
          } else if (sub === "frame" && method === "GET") {
            const frame = manager.get(id).lastFrame;
            if (!frame) throw new NotFoundError("No frame yet");
            res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-store" });
            return res.end(Buffer.from(frame.data, "base64"));
          } else if (sub === "logs" && method === "GET") {
            return send(res, 200, manager.get(id).logs);
          } else if (sub === "console" && method === "GET") {
            return send(res, 200, manager.get(id).consoleLog.slice(-500));
          } else if (sub === "connect" && method === "GET") {
            requireRole(principal, "operator", id);
            const session = manager.get(id);
            return send(res, 200, {
              connectUrl: connectUrlFor(publicBase(req), session),
              seleniumRemoteUrl: `${publicBase(req)}/webdriver/${encodeURIComponent(id)}/${session.signingKey}`,
              signingKey: session.signingKey,
            });
          } else if (sub === "network" && method === "GET") {
            const session = manager.get(id);
            return send(res, 200, { rules: session.network, entries: session.networkLog.slice(-300) });
          } else if (sub === "downloads" && method === "GET") {
            const session = manager.get(id);
            if (!subId) return send(res, 200, session.downloads);
            const entry = session.downloads.find((d) => d.name === subId && d.state === "done");
            if (!entry) throw new NotFoundError(`No download "${subId}"`);
            res.writeHead(200, {
              "content-type": "application/octet-stream",
              "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(entry.name)}`,
            });
            return fs.createReadStream(entry.path).pipe(res);
          } else if (sub === "files" && method === "POST") {
            requireRole(principal, "operator", id);
            manager.get(id);
            const name = path.basename(url.searchParams.get("name") ?? "");
            if (!name || name.startsWith(".")) throw new HttpError(400, "Pass ?name=<file name>");
            const dir = path.join(UPLOADS_DIR, id);
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, name), await readBody(req, 200 * 1024 * 1024));
            return send(res, 201, { name });
          } else if (method === "POST") {
            requireRole(principal, "operator", id);
            if (!isAction(sub)) throw new NotFoundError(`Unknown action "${sub}"`);
            return send(res, 200, await manager.get(id).run(sub, await readJson(req)));
          }
        }
      }
      return send(res, 404, { error: "Not found" });
    } catch (err) {
      const status =
        err instanceof HttpError ? err.status : err instanceof NotFoundError ? 404 : err instanceof CapacityError ? 429 : 500;
      if (!res.headersSent) send(res, status, { error: cleanError(err) });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const cdpMatch = url.pathname.match(/^\/cdp\/([^/]+)\/?(.*)$/);
    if (cdpMatch) {
      const session = manager.sessions.get(decodeURIComponent(cdpMatch[1]));
      const principal = authenticate(req, url);
      const allowed =
        !!session &&
        (signingKeyOk(session, url.searchParams.get("signingKey") ?? (req.headers["x-bb-signing-key"] as string | undefined)) ||
          (!!principal && principal.role !== "viewer" && (!principal.sessionId || principal.sessionId === session.id)));
      if (!session || !allowed) {
        socket.write(`HTTP/1.1 ${session ? "401 Unauthorized" : "404 Not Found"}\r\n\r\n`);
        socket.destroy();
        return;
      }
      proxyCdpUpgrade(req, socket, head, session, cdpMatch[2]);
      return;
    }
    const principal = url.pathname === "/ws" ? authenticate(req, url) : null;
    if (!principal) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, principal));
  });

  type Client = { ws: WebSocket; principal: Principal; id: string; watched: Session | null };
  const clients = new Set<Client>();
  const sendTo = (client: Client, payload: unknown) => {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(JSON.stringify(payload));
  };

  let sessionsTimer: NodeJS.Timeout | null = null;
  const pushSessions = () => {
    if (sessionsTimer) return;
    sessionsTimer = setTimeout(async () => {
      sessionsTimer = null;
      const all = await manager.list();
      for (const client of clients) {
        sendTo(client, { type: "sessions", sessions: all.filter((s) => canSee(client.principal, s.id)) });
      }
    }, 120);
  };

  const pendingNetwork = new Map<string, Map<number, unknown>>();
  let networkTimer: NodeJS.Timeout | null = null;
  const flushNetwork = () => {
    networkTimer = null;
    for (const [sessionId, entries] of pendingNetwork) {
      const list = [...entries.values()];
      for (const client of clients) if (client.watched?.id === sessionId) sendTo(client, { type: "network", sessionId, entries: list });
    }
    pendingNetwork.clear();
  };

  const toWatchers = (session: Session, payload: unknown) => {
    for (const client of clients) if (client.watched === session) sendTo(client, payload);
  };

  manager.on("created", pushSessions);
  manager.on("closed", pushSessions);
  manager.on("update", pushSessions);
  manager.on("presence", pushSessions);
  manager.on("log", (session: Session, entry: unknown) => toWatchers(session, { type: "log", entry }));
  manager.on("console", (session: Session, entry: unknown) => toWatchers(session, { type: "console", sessionId: session.id, entry }));
  manager.on("cdp", pushSessions);
  manager.on("queue", pushSessions);
  manager.on("downloads", (session: Session) => toWatchers(session, { type: "downloads", sessionId: session.id, downloads: session.downloads }));
  manager.on("recorded", (session: Session, meta: unknown) => {
    for (const client of clients) if (canSee(client.principal, session.id)) sendTo(client, { type: "recorded", recording: meta });
  });
  manager.on("network", (session: Session, entry: { id: number }) => {
    let map = pendingNetwork.get(session.id);
    if (!map) pendingNetwork.set(session.id, (map = new Map()));
    map.set(entry.id, entry);
    networkTimer ??= setTimeout(flushNetwork, 250);
  });

  wss.on("connection", (ws: WebSocket, principal: Principal) => {
    const client: Client = { ws, principal, id: crypto.randomBytes(6).toString("hex"), watched: null };
    clients.add(client);
    const canControl = () =>
      !!client.watched && (principal.role === "admin" || principal.role === "operator") && canSee(principal, client.watched.id);

    const onFrame = (frame: { data: string; width: number; height: number }) => {
      if (ws.readyState !== ws.OPEN || ws.bufferedAmount > 4_000_000) return;
      ws.send(JSON.stringify({ type: "frame", sessionId: client.watched?.id, ...frame }));
    };
    const unwatch = () => {
      const session = client.watched;
      if (!session) return;
      session.off("frame", onFrame);
      session.watchers.delete(client.id);
      if (session.controller?.clientId === client.id) session.controller = null;
      session.emit("presence");
      void session.releaseScreencast();
      client.watched = null;
    };

    sendTo(client, { type: "hello", principal, clientId: client.id });
    void visibleSessions(principal).then((sessions) => sendTo(client, { type: "sessions", sessions }));

    ws.on("message", async (raw) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      try {
        if (msg.type === "watch") {
          unwatch();
          const session = msg.sessionId && canSee(principal, msg.sessionId) ? manager.sessions.get(msg.sessionId) : undefined;
          if (!session) return;
          client.watched = session;
          session.on("frame", onFrame);
          session.watchers.set(client.id, { name: principal.name });
          session.emit("presence");
          sendTo(client, {
            type: "snapshot",
            sessionId: session.id,
            logs: session.logs.slice(-150),
            network: session.networkLog.slice(-300),
            downloads: session.downloads,
            console: session.consoleLog.slice(-200),
          });
          if (session.lastFrame) onFrame(session.lastFrame);
          await session.acquireScreencast();
          return;
        }
        const session = client.watched;
        if (!session || !canControl()) {
          if (msg.type !== "mouse" || msg.event !== "move") sendTo(client, { type: "error", message: "You can only watch this session" });
          return;
        }
        if (msg.type === "control") {
          if (msg.take) {
            if (session.controller && session.controller.clientId !== client.id) {
              sendTo(client, { type: "error", message: `${session.controller.name} is controlling this browser` });
              return;
            }
            session.controller = { clientId: client.id, name: principal.name };
          } else if (session.controller?.clientId === client.id) session.controller = null;
          session.emit("presence");
          return;
        }
        if (session.controller?.clientId !== client.id) return;
        const page = session.page;
        if (msg.type === "mouse") {
          await page.mouse.move(msg.x, msg.y);
          if (msg.event === "down") await page.mouse.down({ button: msg.button, clickCount: msg.clickCount });
          if (msg.event === "up") await page.mouse.up({ button: msg.button, clickCount: msg.clickCount });
        } else if (msg.type === "wheel") {
          await page.mouse.move(msg.x, msg.y);
          await page.mouse.wheel(msg.dx, msg.dy);
        } else if (msg.type === "key") {
          if (msg.text && msg.text.length === 1) await page.keyboard.insertText(msg.text);
          else await page.keyboard.press(msg.key);
        } else if (msg.type === "navigate") {
          await session.run("navigate", { url: msg.url });
        }
      } catch (err) {
        sendTo(client, { type: "error", message: cleanError(err) });
      }
    });
    ws.on("close", () => {
      unwatch();
      clients.delete(client);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port, opts.host, () => {
      server.off("error", reject);
      resolve();
    });
  });
  log.info(`app          ${viewerUrl}`);
  log.info(`MCP (HTTP)   ${viewerUrl}mcp`);

  return {
    backend,
    viewerUrl,
    async close() {
      for (const client of clients) client.ws.terminate();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
