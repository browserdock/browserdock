// Browserbase compatibility: the official SDK, Playwright/Puppeteer over CDP,
// Selenium over the WebDriver proxy, and Stagehand, all pointed at browserdock.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import Browserbase, { toFile } from "@browserbasehq/sdk";
import { chromium } from "playwright-core";
import puppeteer from "puppeteer-core";
import { readZip } from "../dist/zip.js";

const CLI = new URL("../dist/cli.js", import.meta.url).pathname;
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bd-compat-"));
const PORT = 9990 + Math.floor(Math.random() * 100);
const BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, BROWSERDOCK_HOME: HOME, NO_COLOR: "1", BROWSERDOCK_DISCONNECT_GRACE_MS: "800" };
const step = (name) => console.log(`✓ ${name}`);
const only = process.argv.slice(2);
const want = (name) => !only.length || only.includes(name);

const site = http.createServer((req, res) => {
  if (req.url === "/file.txt") {
    res.writeHead(200, { "content-type": "text/plain", "content-disposition": 'attachment; filename="file.txt"' });
    return res.end("downloaded!");
  }
  if (req.url === "/cookie") {
    res.writeHead(200, { "content-type": "text/html", "set-cookie": "who=dock; Max-Age=3600; Path=/" });
    return res.end("<title>Cookie set</title>ok");
  }
  if (req.url === "/json") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ ok: true }));
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<!doctype html><title>Compat page</title><h1>Hello compat</h1><p>Cookies: <span id="c"></span></p>
<a id="dl" href="/file.txt">download</a><input type="file" id="f">
<script>document.getElementById('c').textContent = document.cookie; console.log('page says hi')</script>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const siteUrl = `http://127.0.0.1:${site.address().port}/`;

const server = spawn(process.execPath, [CLI, "-p", String(PORT), "serve", "--headless"], { env, stdio: ["ignore", "ignore", "pipe"] });
let stderr = "";
server.stderr.on("data", (d) => (stderr += d));
for (let i = 0; i < 100 && !stderr.includes("ready"); i++) await new Promise((r) => setTimeout(r, 100));
assert.ok(stderr.includes("ready"), `server did not start:\n${stderr}`);

const bb = new Browserbase({ apiKey: "local", baseURL: BASE });
const projectId = "default";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  // Projects
  const projects = await bb.projects.list();
  assert.equal(projects[0].id, projectId);
  assert.equal((await bb.projects.retrieve(projectId)).id, projectId);
  assert.equal(typeof (await bb.projects.usage(projectId)).browserMinutes, "number");
  step("SDK: projects list / retrieve / usage");

  // Session + Playwright over CDP
  const s1 = await bb.sessions.create({ projectId, userMetadata: { suite: "compat" }, browserSettings: { viewport: { width: 1280, height: 800 } } });
  assert.match(s1.connectUrl, /^ws:\/\/127\.0\.0\.1:\d+\/cdp\//);
  assert.equal(s1.status, "RUNNING");
  const pw = await chromium.connectOverCDP(s1.connectUrl);
  const ctx = pw.contexts()[0];
  const page = ctx.pages()[0];
  await page.goto(siteUrl);
  assert.equal(await page.title(), "Compat page");
  assert.deepEqual(await page.evaluate(() => [innerWidth, innerHeight]), [1280, 800]);
  const info = await (await fetch(`${BASE}/api/sessions/${s1.id}`)).json();
  assert.match(info.url ?? info.tabs?.[0]?.url ?? JSON.stringify(info), /127\.0\.0\.1/);
  step("Playwright connectOverCDP drives the session; browserdock sees the same page");

  // Puppeteer on the same session
  const pp = await puppeteer.connect({ browserWSEndpoint: s1.connectUrl, defaultViewport: null });
  const ppPages = await pp.pages();
  const ppPage = ppPages.find((p) => p.url() === siteUrl);
  assert.ok(ppPage, "puppeteer sees the playwright page");
  assert.equal(await ppPage.$eval("h1", (el) => el.textContent), "Hello compat");
  pp.disconnect();
  step("Puppeteer connect attaches to the same browser");

  // Uploads
  const up = await bb.sessions.uploads.create(s1.id, { file: await toFile(Buffer.from("hello upload"), "hello.txt") });
  assert.ok(fs.existsSync(up.path ?? ""), "upload stored");
  await page.setInputFiles("#f", up.path);
  assert.equal(await page.$eval("#f", (el) => el.files[0].name), "hello.txt");
  step("SDK: sessions.uploads.create puts a file on the browser host");

  // Downloads
  await page.click("#dl");
  await sleep(1500);
  const zipRes = await bb.sessions.downloads.list(s1.id);
  const zipBuf = Buffer.from(await zipRes.arrayBuffer());
  const entries = readZip(zipBuf);
  assert.ok(entries.some((e) => e.data.toString() === "downloaded!"), `downloads zip has the file (${entries.map((e) => e.name)})`);
  step("SDK: sessions.downloads.list returns a zip of downloads");

  // List / retrieve / debug / logs / update metadata
  const listed = await bb.sessions.list({ q: "user_metadata['suite']:'compat'" });
  assert.ok(listed.some((s) => s.id === s1.id));
  assert.equal((await bb.sessions.list({ q: "user_metadata['suite']:'other'" })).length, 0);
  assert.equal((await bb.sessions.retrieve(s1.id)).status, "RUNNING");
  const debug = await bb.sessions.debug(s1.id);
  assert.match(debug.debuggerFullscreenUrl, /#\/embed\//);
  assert.ok(debug.pages.length >= 1);
  const viewer = await fetch(debug.debuggerFullscreenUrl.split("#")[0]);
  assert.equal(viewer.status, 200);
  const logs = await bb.sessions.logs.list(s1.id);
  assert.ok(logs.some((l) => l.method === "Page.navigate" || l.method === "Runtime.consoleAPICalled"), "CDP / console logs recorded");
  step("SDK: sessions list (metadata query) / retrieve / debug (embed URL) / logs");

  // Release
  await pw.close();
  const released = await bb.sessions.update(s1.id, { projectId, status: "REQUEST_RELEASE" });
  assert.equal(released.status, "COMPLETED");
  assert.equal((await bb.sessions.retrieve(s1.id)).status, "COMPLETED");
  const replays = await fetch(`${BASE}/v1/sessions/${s1.id}/replays`).then((r) => r.json());
  assert.ok(replays.pageCount >= 1, "recorded by default");
  step("SDK: REQUEST_RELEASE completes the session; it was recorded");

  // Contexts persist cookies across sessions
  const context = await bb.contexts.create({ projectId });
  const sA = await bb.sessions.create({ projectId, browserSettings: { context: { id: context.id, persist: true } } });
  {
    const b = await chromium.connectOverCDP(sA.connectUrl);
    await b.contexts()[0].pages()[0].goto(siteUrl + "cookie");
    await b.close();
  }
  await bb.sessions.update(sA.id, { projectId, status: "REQUEST_RELEASE" });
  const sB = await bb.sessions.create({ projectId, browserSettings: { context: { id: context.id, persist: false } } });
  {
    const b = await chromium.connectOverCDP(sB.connectUrl);
    const p = b.contexts()[0].pages()[0];
    await p.goto(siteUrl);
    assert.equal(await p.$eval("#c", (el) => el.textContent), "who=dock");
    await b.close();
  }
  await bb.sessions.update(sB.id, { projectId, status: "REQUEST_RELEASE" });
  assert.equal((await bb.contexts.retrieve(context.id)).id, context.id);
  await bb.contexts.delete(context.id);
  await assert.rejects(bb.contexts.retrieve(context.id));
  step("SDK: contexts persist cookies across sessions, then delete");

  // keepAlive=false closes when the client disconnects; keepAlive=true doesn't
  const short = await bb.sessions.create({ projectId });
  const keep = await bb.sessions.create({ projectId, keepAlive: true });
  for (const s of [short, keep]) {
    const b = await chromium.connectOverCDP(s.connectUrl);
    await b.contexts()[0].pages()[0].goto(siteUrl);
    await b.close();
  }
  await sleep(2000);
  assert.equal((await bb.sessions.retrieve(short.id)).status, "COMPLETED");
  assert.equal((await bb.sessions.retrieve(keep.id)).status, "RUNNING");
  await bb.sessions.update(keep.id, { projectId, status: "REQUEST_RELEASE" });
  step("keepAlive: false closes on disconnect, true keeps running");

  // Fetch API
  const fetched = await bb.fetchAPI.create({ url: siteUrl + "json" });
  assert.equal(fetched.statusCode, 200);
  assert.match(String(fetched.content), /"ok":\s*true/);
  const md = await fetch(`${BASE}/v1/fetch`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: siteUrl, format: "markdown" }),
  }).then((r) => r.json());
  assert.match(md.content, /# Hello compat/);
  step("SDK: fetchAPI.create (raw) and markdown rendering");

  // Selenium
  if (want("selenium")) {
    const { Builder } = await import("selenium-webdriver");
    const chrome = await import("selenium-webdriver/chrome.js");
    const s = await bb.sessions.create({ projectId, keepAlive: true });
    const driver = await new Builder()
      .forBrowser("chrome")
      .setChromeOptions(new chrome.Options())
      .usingServer(`${s.seleniumRemoteUrl}/${s.signingKey}`)
      .build();
    await driver.get(siteUrl);
    assert.equal(await driver.getTitle(), "Compat page");
    await driver.quit();
    assert.equal((await bb.sessions.retrieve(s.id)).status, "RUNNING", "quit detaches without killing the session");
    await bb.sessions.update(s.id, { projectId, status: "REQUEST_RELEASE" });
    step("Selenium via seleniumRemoteUrl (chromedriver attached to the session)");
  }

  // Stagehand
  if (want("stagehand")) {
    const { browserbase, Stagehand, getExtensionArchive } = await import("@browserbasehq/stagehand");
    const before = (await bb.sessions.list()).length;
    const browser = await browserbase.launch({ apiKey: "local", baseUrl: BASE, projectId });
    const stagehand = await Stagehand.create({ browser, model: { modelName: "openai/gpt-5.4-mini", apiKey: "unused" } });
    const [p] = await browser.context.pages();
    await p.goto(siteUrl);
    assert.equal(await p.title(), "Compat page");
    assert.equal((await bb.sessions.list()).length, before + 1);
    await stagehand.close();
    await browser.close();
    const ext = await bb.extensions.create({ file: await toFile(await getExtensionArchive(), "stagehand.zip") });
    assert.equal((await bb.extensions.retrieve(ext.id)).id, ext.id);
    const kept = await bb.sessions.create({ projectId, keepAlive: true, extensionId: ext.id });
    const again = await browserbase.connect({ apiKey: "local", baseUrl: BASE, sessionId: kept.id });
    const sh2 = await Stagehand.create({ browser: again, model: { modelName: "openai/gpt-5.4-mini", apiKey: "unused" } });
    const [p2] = await again.context.pages();
    await p2.goto(siteUrl);
    assert.equal(await p2.title(), "Compat page");
    await sh2.close();
    await again.close();
    await bb.sessions.update(kept.id, { projectId, status: "REQUEST_RELEASE" }).catch(() => {});
    await bb.extensions.delete(ext.id);
    step("Stagehand 4 browserbase.launch({ baseUrl }) creates a session and navigates; browserbase.connect attaches to a session with an uploaded extension");
  }

  console.log("\nAll compat checks passed.");
} finally {
  server.kill("SIGTERM");
  site.close();
  await new Promise((r) => server.once("exit", r));
  fs.rmSync(HOME, { recursive: true, force: true });
}
