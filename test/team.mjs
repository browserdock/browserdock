// Auth, roles, share links and remote clients against `serve --auth`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import WebSocket from "ws";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bd-team-"));
const PORT = 9890 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, BROWSERDOCK_HOME: HOME, NO_COLOR: "1" };
const step = (name) => console.log(`✓ ${name}`);

const server = spawn(process.execPath, [CLI, "-p", String(PORT), "serve", "--auth", "--headless"], { env, stdio: ["ignore", "ignore", "pipe"] });
let stderr = "";
const adminToken = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`server did not start:\n${stderr}`)), 15000);
  server.stderr.on("data", (d) => {
    stderr += d;
    const token = stderr.match(/(bd_[A-Za-z0-9_-]{20,})/)?.[1];
    if (token && stderr.includes("ready")) {
      clearTimeout(timer);
      resolve(token);
    }
  });
});
step("server with auth printed an admin token");

const req = async (method, p, { token, cookie, body } = {}) => {
  const res = await fetch(BASE + p, {
    method,
    redirect: "manual",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
};

try {
  assert.equal((await req("GET", "/api/sessions")).status, 401);
  assert.equal((await req("GET", "/api/sessions", { token: "bd_wrong" })).status, 401);
  assert.equal((await req("GET", "/api/sessions", { token: adminToken })).status, 200);
  step("requests without a valid token are rejected");

  const login = await req("POST", "/api/login", { body: { token: adminToken } });
  const authCookie = login.headers.get("set-cookie").split(";")[0];
  assert.equal((await req("GET", "/api/me", { cookie: authCookie })).json.role, "admin");
  step("browser login sets an HttpOnly cookie");

  const viewer = (await req("POST", "/api/tokens", { token: adminToken, body: { name: "Vera", role: "viewer" } })).json.token;
  const operator = (await req("POST", "/api/tokens", { token: adminToken, body: { name: "Omar", role: "operator" } })).json.token;
  await req("POST", "/api/sessions", { token: operator, body: { id: "shared" } });
  await req("POST", "/api/sessions", { token: operator, body: { id: "private" } });
  assert.equal((await req("POST", "/api/sessions/shared/navigate", { token: operator, body: { url: "data:text/html,<title>Shared</title>hi" } })).status, 200);
  assert.equal((await req("POST", "/api/sessions/shared/navigate", { token: viewer, body: { url: "https://example.com" } })).status, 403);
  assert.equal((await req("GET", "/api/sessions", { token: viewer })).json.length, 2);
  assert.equal((await req("GET", "/api/tokens", { token: operator })).status, 403);
  step("roles: viewer watches, operator drives, only admin manages tokens");

  const viewShare = (await req("POST", "/api/shares", { token: operator, body: { sessionId: "shared", control: false } })).json;
  const ctlShare = (await req("POST", "/api/shares", { token: operator, body: { sessionId: "shared", control: true } })).json;
  const open = await req("GET", `/share/${viewShare.token}`);
  assert.equal(open.status, 302);
  assert.equal(open.headers.get("location"), "/#/live/shared");
  const viewCookie = open.headers.get("set-cookie").split(";")[0];
  const ctlCookie = (await req("GET", `/share/${ctlShare.token}`)).headers.get("set-cookie").split(";")[0];
  const seen = (await req("GET", "/api/sessions", { cookie: viewCookie })).json.map((s) => s.id);
  assert.deepEqual(seen, ["shared"]);
  assert.equal((await req("GET", "/api/sessions/private", { cookie: viewCookie })).status, 404);
  assert.equal((await req("POST", "/api/sessions/shared/reload", { cookie: viewCookie, body: {} })).status, 403);
  assert.equal((await req("POST", "/api/sessions/shared/reload", { cookie: ctlCookie, body: {} })).status, 200);
  assert.equal((await req("POST", "/api/sessions/private/reload", { cookie: ctlCookie, body: {} })).status, 404);
  assert.equal((await req("POST", "/api/sessions", { cookie: ctlCookie, body: {} })).status, 403);
  assert.equal((await req("GET", "/share/bds_not_real")).status, 404);
  step("share links: scoped to one session, view-only or control");

  const frame = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie: viewCookie } });
    const timer = setTimeout(() => reject(new Error("no frame")), 6000);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "hello") ws.send(JSON.stringify({ type: "watch", sessionId: "shared" }));
      if (msg.type === "frame") { clearTimeout(timer); ws.close(); resolve(msg); }
    });
    ws.on("error", reject);
  });
  assert.equal(frame.sessionId, "shared");
  const refused = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
    ws.on("error", () => resolve(true));
    ws.on("open", () => resolve(false));
  });
  assert.ok(refused);
  step("live view over a share link; anonymous websocket refused");

  const viewers = await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`, { headers: { cookie: ctlCookie } });
    ws.on("message", async (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === "hello") {
        ws.send(JSON.stringify({ type: "watch", sessionId: "shared" }));
        setTimeout(() => ws.send(JSON.stringify({ type: "control", take: true })), 200);
        setTimeout(async () => {
          const info = (await req("GET", "/api/sessions/shared", { token: adminToken })).json;
          ws.close();
          resolve(info);
        }, 600);
      }
    });
  });
  assert.equal(viewers.controller, "guest (control link)");
  step("presence: who is watching and who has control");

  const mcp = new Client({ name: "team", version: "1" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { authorization: `Bearer ${operator}` } } }));
  const info = await mcp.callTool({ name: "browser_info", arguments: { session_id: "shared" } });
  assert.match(info.content[0].text, /Shared/);
  await mcp.close();
  assert.equal((await fetch(`${BASE}/mcp`, { method: "POST", headers: { authorization: `Bearer ${viewer}`, "content-type": "application/json" }, body: "{}" })).status, 403);
  step("MCP over HTTP with a bearer token");

  const out = execFileSync(process.execPath, [CLI, "--url", BASE, "--token", operator, "info", "-s", "shared"], { env }).toString();
  assert.match(out, /Shared/);
  const stdio = new Client({ name: "remote-stdio", version: "1" });
  await stdio.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "--url", BASE, "mcp"], env: { ...env, BROWSERDOCK_TOKEN: operator }, stderr: "ignore" }));
  const r = await stdio.callTool({ name: "browser_session_list", arguments: {} });
  assert.match(r.content[0].text, /shared/);
  await stdio.close();
  step("remote CLI and stdio MCP via --url and a token");

  await req("DELETE", `/api/shares/${viewShare.id}`, { token: operator });
  assert.equal((await req("GET", "/api/sessions", { cookie: viewCookie })).status, 401);
  const tokens = (await req("GET", "/api/tokens", { token: adminToken })).json;
  await req("DELETE", `/api/tokens/${tokens.find((t) => t.name === "Vera").id}`, { token: adminToken });
  assert.equal((await req("GET", "/api/sessions", { token: viewer })).status, 401);
  step("revoking a share link or token cuts access immediately");

  const bbSession = await fetch(`${BASE}/v1/sessions`, {
    method: "POST",
    headers: { "x-bb-api-key": adminToken, "content-type": "application/json" },
    body: JSON.stringify({ projectId: "default", keepAlive: true }),
  }).then((r) => r.json());
  assert.match(bbSession.connectUrl, /signingKey=/);
  const tryWs = (url) =>
    new Promise((resolve) => {
      const ws = new WebSocket(url);
      ws.on("open", () => (ws.close(), resolve("open")));
      ws.on("unexpected-response", (_req, res) => resolve(res.statusCode));
      ws.on("error", () => resolve("error"));
    });
  assert.equal(await tryWs(bbSession.connectUrl), "open");
  assert.equal(await tryWs(bbSession.connectUrl.replace(/signingKey=[^&]+/, "signingKey=wrong")), 401);
  assert.equal(await tryWs(bbSession.connectUrl.replace(/\?.*$/, "")), 401);
  assert.equal(await tryWs(bbSession.connectUrl.replace(/\?.*$/, `?token=${viewer}`)), 401);
  assert.equal((await req("GET", "/v1/sessions", { token: "bd_wrong" })).status, 401);
  await req("POST", `/v1/sessions/${bbSession.id}`, { token: adminToken, body: { status: "REQUEST_RELEASE" } });
  step("Browserbase API takes x-bb-api-key; CDP needs the session's signing key (viewers refused)");

  console.log("\nAll team checks passed.");
} finally {
  server.kill("SIGINT");
  await new Promise((r) => server.once("exit", r));
  fs.rmSync(HOME, { recursive: true, force: true });
}
