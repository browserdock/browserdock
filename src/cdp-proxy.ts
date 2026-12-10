import type http from "node:http";
import type { Duplex } from "node:stream";
import WebSocket, { WebSocketServer } from "ws";
import type { Session } from "./session.js";

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
const QUIET = new Set(["Page.screencastFrame", "Page.screencastFrameAck"]);

function upstreamFor(session: Session, rest: string) {
  const base = new URL(session.cdpUrl);
  if (rest.startsWith("devtools/page/") || rest.startsWith("devtools/browser/")) base.pathname = `/${rest}`;
  return base.toString();
}

export function proxyCdpUpgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer, session: Session, rest: string) {
  const target = upstreamFor(session, rest);
  wss.handleUpgrade(req, socket, head, (client) => {
    const upstream = new WebSocket(target, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
    const queue: { data: WebSocket.RawData; binary: boolean }[] = [];
    const pending = new Map<number, { method: string; params: Record<string, unknown>; ts: number; raw: string; sid?: string }>();
    const pageIds = new Map<string, number>();
    const pageId = (sid?: string) => {
      if (!sid) return 0;
      if (!pageIds.has(sid)) pageIds.set(sid, pageIds.size + 1);
      return pageIds.get(sid)!;
    };
    session.cdpClients++;
    session.touch();
    session.emit("cdp", { connected: true, clients: session.cdpClients });

    const inspectOutgoing = (data: WebSocket.RawData, binary: boolean) => {
      if (binary) return;
      const raw = data.toString();
      try {
        const msg = JSON.parse(raw) as { id?: number; method?: string; params?: Record<string, unknown>; sessionId?: string };
        if (typeof msg.id === "number" && msg.method && !QUIET.has(msg.method)) {
          pending.set(msg.id * 1e6 + pageId(msg.sessionId), {
            method: msg.method,
            params: msg.params ?? {},
            ts: Date.now(),
            raw: raw.length > 2000 ? raw.slice(0, 2000) + "…" : raw,
            sid: msg.sessionId,
          });
        }
      } catch {}
    };
    const inspectIncoming = (data: WebSocket.RawData, binary: boolean) => {
      if (binary || !pending.size) return;
      const raw = data.toString();
      if (raw.length > 5_000_000) return;
      try {
        const msg = JSON.parse(raw) as { id?: number; result?: Record<string, unknown>; error?: unknown; sessionId?: string };
        if (typeof msg.id !== "number") return;
        const key = msg.id * 1e6 + pageId(msg.sessionId);
        const req = pending.get(key);
        if (!req) return;
        pending.delete(key);
        const now = Date.now();
        session.recordCdp({
          method: req.method,
          pageId: pageId(req.sid),
          sessionId: session.id,
          timestamp: req.ts,
          request: { timestamp: req.ts, params: req.params, rawBody: req.raw },
          response: {
            timestamp: now,
            result: (msg.result ?? (msg.error ? { error: msg.error } : {})) as Record<string, unknown>,
            rawBody: raw.length > 2000 ? raw.slice(0, 2000) + "…" : raw,
          },
        });
      } catch {}
    };

    client.on("message", (data, binary) => {
      session.touch();
      if (!binary && keepDownloads(data, client)) return;
      inspectOutgoing(data, binary);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary });
      else queue.push({ data, binary });
    });
    upstream.on("open", () => {
      for (const m of queue.splice(0)) upstream.send(m.data, { binary: m.binary });
    });
    upstream.on("message", (data, binary) => {
      inspectIncoming(data, binary);
      if (client.readyState === WebSocket.OPEN) client.send(data, { binary });
    });
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      session.cdpClients = Math.max(0, session.cdpClients - 1);
      session.emit("cdp", { connected: false, clients: session.cdpClients });
      if (client.readyState === WebSocket.OPEN) client.close();
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) upstream.terminate();
    };
    client.on("close", finish);
    client.on("error", finish);
    upstream.on("close", finish);
    upstream.on("error", finish);
    session.once("closed", finish);
  });
}

// Downloads always land in the session's downloads folder so the downloads API
// can return them; a client asking to move them elsewhere gets a no-op success.
function keepDownloads(data: WebSocket.RawData, client: WebSocket) {
  const raw = data.toString();
  if (!raw.includes("etDownloadBehavior")) return false;
  try {
    const msg = JSON.parse(raw) as { id?: number; method?: string; sessionId?: string };
    if (msg.method !== "Browser.setDownloadBehavior" && msg.method !== "Page.setDownloadBehavior") return false;
    client.send(JSON.stringify({ id: msg.id, result: {}, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}) }));
    return true;
  } catch {
    return false;
  }
}

export async function cdpHttp(session: Session, rest: string, wsFor: (path: string) => string) {
  const base = new URL(session.cdpUrl);
  const res = await fetch(`http://${base.host}/${rest}`, { signal: AbortSignal.timeout(5000) });
  const text = await res.text();
  const rewrite = (url: string) => {
    const u = new URL(url);
    return wsFor(u.pathname.startsWith("/devtools/browser/") ? "" : u.pathname);
  };
  try {
    const json = JSON.parse(text);
    const fix = (o: Record<string, unknown>) => {
      if (typeof o.webSocketDebuggerUrl === "string") o.webSocketDebuggerUrl = rewrite(o.webSocketDebuggerUrl);
      delete o.devtoolsFrontendUrl;
      return o;
    };
    return Array.isArray(json) ? json.map(fix) : fix(json);
  } catch {
    return { error: text };
  }
}
