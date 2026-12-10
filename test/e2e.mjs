import http from "node:http";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import WebSocket from "ws";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bd-test-home-"));

const PORT = 9790 + Math.floor(Math.random() * 100);
const PAGE = `<!doctype html><title>Form test</title>
<h1>Signup</h1>
<label for="name">Name</label><input id="name" placeholder="Your name">
<select id="plan"><option value="free">Free</option><option value="pro">Pro</option></select>
<button id="go" onclick="setTimeout(() => { document.getElementById('out').textContent = 'Hello ' + document.getElementById('name').value + ' on ' + document.getElementById('plan').value }, 300)">Submit</button>
<p id="out"></p><a href="/next">Next page</a> <a href="/report.csv" id="dl">Download report</a>
<a href="/next" target="_blank" id="popup">Open in new tab</a>
<input type="file" id="file" onchange="document.getElementById('picked').textContent = this.files[0].name + ':' + this.files[0].size">
<p id="picked"></p><img src="/pixel.png" id="img">`;

const site = http.createServer((req, res) => {
  if (req.url === "/report.csv") {
    res.writeHead(200, { "content-type": "text/csv", "content-disposition": 'attachment; filename="report.csv"' });
    return res.end("a,b\n1,2\n");
  }
  if (req.url === "/pixel.png") {
    res.writeHead(200, { "content-type": "image/png" });
    return res.end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(req.url === "/next" ? "<title>Next</title><h1>Second page</h1>" : PAGE);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const siteUrl = `http://127.0.0.1:${site.address().port}/`;

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [
    new URL("../dist/cli.js", import.meta.url).pathname,
    "-p", String(PORT), "mcp", "--headless",
    "--plugin", new URL("../examples/plugins/cookie-banners.mjs", import.meta.url).pathname,
  ],
  env: { ...process.env, BROWSERDOCK_HOME: HOME },
  stderr: "pipe",
});
const client = new Client({ name: "e2e", version: "1.0.0" });
await client.connect(transport);

const text = (r) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  if (r.isError) throw new Error(`${name} failed: ${text(r)}`);
  return r;
};
const step = (name) => console.log(`✓ ${name}`);

const { tools } = await client.listTools();
assert.ok(tools.some((t) => t.name === "browser_navigate"));
step(`${tools.length} tools listed`);

assert.match(text(await call("browser_navigate", { url: siteUrl })), /Form test/);
step("navigate");

const snap = text(await call("browser_snapshot"));
const ref = (label) => snap.match(new RegExp(`\\[(e\\d+)\\] [a-z]+ "${label}"`))?.[1];
assert.ok(ref("Name") && ref("Submit"), snap);
step("snapshot refs");

await call("browser_type", { target: ref("Name"), text: "Ada" });
await call("browser_select", { target: "#plan", value: "Pro" });
await call("browser_click", { target: ref("Submit") });
await call("browser_wait", { text: "Hello Ada" });
assert.equal(text(await call("browser_extract", { target: "#out" })), "Hello Ada on pro");
step("type / select / click / wait / extract");

const shot = await call("browser_screenshot");
assert.ok(shot.content.some((c) => c.type === "image" && c.data.length > 1000));
step("screenshot image");

const failed = await client.callTool({ name: "browser_click", arguments: { target: "#missing", timeout_ms: 500 } });
assert.ok(failed.isError);
step("errors are reported, not thrown");

// live viewer gets frames
const frames = await new Promise((resolve, reject) => {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
  const timer = setTimeout(() => reject(new Error("no frame within 5s")), 5000);
  ws.on("open", () => ws.send(JSON.stringify({ type: "watch", sessionId: "default" })));
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString());
    if (msg.type === "frame") {
      clearTimeout(timer);
      ws.close();
      resolve(msg);
    }
  });
});
assert.ok(frames.data.length > 1000);
step("live viewer receives screencast frames");

// MCP over HTTP shares the same browser
const http2 = new Client({ name: "e2e-http", version: "1.0.0" });
await http2.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT}/mcp`)));
assert.match(text(await http2.callTool({ name: "browser_info", arguments: {} })), /Form test/);
await http2.close();
step("MCP over HTTP sees the same session");

await call("browser_click", { target: "text=Next page" });
assert.match(text(await call("browser_info")), /Next/);
await call("browser_back");
step("link navigation and history");

// tabs
await call("browser_click", { target: "#popup" });
assert.match(text(await call("browser_tabs")), /\* t2 +Next/);
await call("browser_tab_switch", { tab: "t1" });
assert.match(text(await call("browser_info")), /Form test/);
await call("browser_tab_close", { tab: "t2" });
assert.doesNotMatch(text(await call("browser_tabs")), /t2/);
step("multi-tab: popup, switch, close");

// upload
const upload = path.join(HOME, "hello.txt");
fs.writeFileSync(upload, "hello world");
await call("browser_upload", { target: "#file", files: [upload] });
assert.equal(text(await call("browser_extract", { target: "#picked" })), "hello.txt:11");
step("file upload");

// download
await call("browser_click", { target: "#dl" });
let downloads = "";
for (let i = 0; i < 20 && !downloads.includes("✓"); i++) {
  await new Promise((r) => setTimeout(r, 150));
  downloads = text(await call("browser_downloads"));
}
assert.match(downloads, /✓ report\.csv/);
assert.equal(fs.readFileSync(path.join(HOME, "downloads", "default", "report.csv"), "utf8"), "a,b\n1,2\n");
step("file download saved to disk");

// network controls
await call("browser_network", { block_types: ["image"], block: ["*nothing-here*"] });
await call("browser_reload");
await call("browser_wait", { ms: 300 });
assert.match(text(await call("browser_network_log", { filter: "pixel.png" })), /ERR image.*BLOCKED_BY_CLIENT/);
await call("browser_network", { headers: { "x-bd-test": "yes" }, clear: true });
const headerSeen = new Promise((resolve) => site.once("request", (req) => resolve(req.headers["x-bd-test"])));
await call("browser_reload");
assert.equal(await headerSeen, "yes");
await call("browser_network", { offline: true });
const offline = await client.callTool({ name: "browser_reload", arguments: {} });
assert.ok(offline.isError);
await call("browser_network", { clear: true });
step("network: block types, extra headers, offline, request log");

// recording
await call("browser_recording_start");
await call("browser_navigate", { url: siteUrl + "next" });
await call("browser_back");
await call("browser_wait", { ms: 400 });
const stopped = text(await call("browser_recording_stop"));
const recId = stopped.match(/Recording (\S+) saved/)[1];
const rec = await (await fetch(`http://127.0.0.1:${PORT}/api/recordings/${recId}`)).json();
assert.ok(rec.frames.length >= 1, "recording has frames");
assert.ok(rec.events.some((e) => e.type === "action" && e.action === "navigate"));
const frame = await fetch(`http://127.0.0.1:${PORT}/api/recordings/${recId}/frames/${rec.frames[0].n}`);
assert.equal(frame.headers.get("content-type"), "image/jpeg");
step(`recording: ${rec.frames.length} frames, ${rec.events.length} events, replayable over the API`);

// plugin
assert.match(text(await call("browser_markdown")), /# Signup/);
step("markdown action");
assert.match(text(await call("browser_dismiss_cookies")), /cookie banner/);
assert.ok(tools.some((t) => t.name === "web_search") && tools.some((t) => t.name === "web_fetch"));
step("plugin tool (browser_dismiss_cookies) + web tools listed");

await call("browser_session_start", { session_id: "second" });
await call("browser_navigate", { session_id: "second", url: siteUrl + "next" });
const list = text(await call("browser_session_list"));
assert.match(list, /default/);
assert.match(list, /second/);
await call("browser_session_stop", { session_id: "second" });
step("multiple isolated sessions");

await client.close();
site.close();
fs.rmSync(HOME, { recursive: true, force: true });
console.log("\nAll checks passed.");
