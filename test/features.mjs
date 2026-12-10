// Session features: stealth, proxy, locale/timezone/geolocation, ad blocking,
// allowed domains, CAPTCHA solving (mock provider), limits and timeouts,
// console logs, MP4 export, fetch and search.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bd-features-"));
process.env.BROWSERDOCK_HOME = HOME;
process.env.BROWSERDOCK_HOUSEKEEPING_MS = "500";
process.env.NO_COLOR = "1";

const { SessionManager, CapacityError } = await import("../dist/session.js");
const { recordingVideo, ffmpegPath } = await import("../dist/video.js");
const { webFetch, webSearch, closeRenderer } = await import("../dist/web.js");

const step = (name) => console.log(`✓ ${name}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));

// Site
const site = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html" });
  if (req.url === "/captcha") {
    return res.end(`<title>Captcha</title><form><div class="g-recaptcha" data-sitekey="site-key-123" data-callback="onSolved"></div>
<textarea name="g-recaptcha-response" style="display:none"></textarea></form>
<p id="state">unsolved</p><script>function onSolved(t){document.getElementById('state').textContent='solved:'+t}</script>`);
  }
  res.end(`<title>Feature page</title><h1>Features</h1><script>console.log('hello from page'); console.error('oops from page')</script>`);
});
const sitePort = await listen(site);
const siteUrl = `http://127.0.0.1:${sitePort}/`;

// Authenticating forward proxy that also serves *.test hosts itself
const proxyHits = [];
const proxy = http.createServer((req, res) => {
  const auth = req.headers["proxy-authorization"];
  if (auth !== "Basic " + Buffer.from("bob:s3cret").toString("base64")) {
    res.writeHead(407, { "proxy-authenticate": 'Basic realm="proxy"' });
    return res.end();
  }
  const url = new URL(req.url);
  proxyHits.push(url.hostname);
  res.writeHead(200, { "content-type": "text/html" });
  res.end(`<title>via proxy ${url.hostname}</title><img src="http://ads.doubleclick.net/banner.png"><img src="http://cdn.allowed.test/a.png">`);
});
proxy.on("connect", (req, socket) => {
  proxyHits.push(req.url.split(":")[0]);
  socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
});
const proxyPort = await listen(proxy);

// Mock CapSolver-style API
let solverCalls = 0;
const solver = http.createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  const json = JSON.parse(body || "{}");
  solverCalls++;
  res.writeHead(200, { "content-type": "application/json" });
  if (req.url === "/createTask") {
    assert.equal(json.clientKey, "test-key");
    assert.equal(json.task.websiteKey, "site-key-123");
    return res.end(JSON.stringify({ errorId: 0, taskId: "t1" }));
  }
  res.end(JSON.stringify({ errorId: 0, status: "ready", solution: { gRecaptchaResponse: "TOKEN-OK" } }));
});
const solverPort = await listen(solver);
process.env.BROWSERDOCK_CAPTCHA_PROVIDER = "capsolver";
process.env.BROWSERDOCK_CAPTCHA_API_KEY = "test-key";
process.env.BROWSERDOCK_CAPTCHA_URL = `http://127.0.0.1:${solverPort}`;
process.env.BROWSERDOCK_CAPTCHA_POLL_MS = "200";

const manager = new SessionManager({ headless: true, maxSessions: 2, queueTimeoutMs: 1500 });
const evaluate = async (s, expression) => (await s.run("evaluate", { expression })).data?.value ?? (await s.page.evaluate(expression));

try {
  // Stealth
  {
    const s = await manager.create({ id: "stealth" });
    await s.run("navigate", { url: siteUrl });
    const v = await s.page.evaluate(async () => {
      const gl = document.createElement("canvas").getContext("webgl");
      const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
      return {
        webdriver: navigator.webdriver,
        ua: navigator.userAgent,
        brands: (navigator.userAgentData?.brands ?? []).map((b) => b.brand).join(","),
        chrome: typeof window.chrome === "object",
        plugins: navigator.plugins.length,
        languages: navigator.languages.length,
        renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "",
        toStringOk: Function.prototype.toString.call(navigator.permissions.query).includes("[native code]"),
      };
    });
    assert.equal(v.webdriver, false);
    assert.doesNotMatch(v.ua, /Headless/i);
    assert.doesNotMatch(v.brands, /Headless/i);
    assert.ok(v.chrome, "window.chrome");
    assert.ok(v.plugins > 0, "plugins");
    assert.ok(v.languages > 0);
    assert.doesNotMatch(v.renderer, /SwiftShader/i);
    assert.ok(v.toStringOk, "patched functions look native");
    await s.close();
    step(`stealth: webdriver=false, UA and brands clean, window.chrome, ${v.plugins} plugins, WebGL "${v.renderer.slice(0, 40)}"`);
  }

  // Locale, timezone, geolocation, viewport, custom UA
  {
    const s = await manager.create({
      id: "geo",
      locale: "de-DE",
      timezone: "Asia/Tokyo",
      geolocation: { latitude: 35.68, longitude: 139.76 },
      viewport: { width: 1024, height: 700 },
    });
    await s.run("navigate", { url: siteUrl });
    const v = await s.page.evaluate(
      () =>
        new Promise((resolve) =>
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ lat: p.coords.latitude, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, lang: navigator.language, w: innerWidth }),
            (e) => resolve({ error: e.message }),
          ),
        ),
    );
    assert.deepEqual(v, { lat: 35.68, tz: "Asia/Tokyo", lang: "de-DE", w: 1024 });
    await s.close();
    const ua = await manager.create({ id: "ua", userAgent: "BrowserdockTest/1.0" });
    assert.equal(await ua.page.evaluate(() => navigator.userAgent), "BrowserdockTest/1.0");
    await ua.close();
    step("locale de-DE, timezone Asia/Tokyo, geolocation, viewport, custom user agent");
  }

  // Proxy with auth, ad blocking, allowed domains
  {
    const s = await manager.create({
      id: "proxied",
      proxy: `http://bob:s3cret@127.0.0.1:${proxyPort}`,
      blockAds: true,
      allowedDomains: ["*.test"],
    });
    await s.run("navigate", { url: "http://shop.test/" });
    assert.equal(await s.page.title(), "via proxy shop.test");
    await sleep(500);
    assert.ok(proxyHits.includes("cdn.allowed.test"), "normal subresources go through the proxy");
    assert.ok(!proxyHits.some((h) => h.includes("doubleclick")), "ad host never requested");
    const blocked = await s.run("navigate", { url: "http://example.org/" }).catch((e) => ({ text: String(e.message) }));
    assert.match(blocked.text, /not allowed|blocked|ERR_BLOCKED/i);
    assert.ok(!proxyHits.includes("example.org"), "disallowed domain never requested");
    await s.close();
    step("proxy with basic auth; block_ads drops ad hosts; allowed_domains blocks other sites");
  }

  // CAPTCHA auto-solve
  {
    const s = await manager.create({ id: "captcha", solveCaptchas: true });
    const events = [];
    s.on("captcha", (e) => events.push(e.state));
    await s.run("navigate", { url: siteUrl + "captcha" });
    for (let i = 0; i < 40 && (await s.page.textContent("#state")) === "unsolved"; i++) await sleep(150);
    assert.equal(await s.page.textContent("#state"), "solved:TOKEN-OK");
    assert.equal(await s.page.inputValue("textarea[name='g-recaptcha-response']"), "TOKEN-OK");
    assert.ok(solverCalls >= 2);
    assert.ok(s.consoleLog.some((e) => e.text === "browserbase-solving-finished"));
    await s.close();
    step("CAPTCHA: detected reCAPTCHA, solved via provider API, token injected, callback fired");
  }

  // Console logs
  {
    const s = await manager.create({ id: "console" });
    await s.run("navigate", { url: siteUrl });
    await sleep(200);
    const r = await s.run("console_logs", {});
    assert.match(r.text, /hello from page/);
    assert.match((await s.run("console_logs", { level: "error" })).text, /oops from page/);
    await s.close();
    step("console logs captured, filterable by level");
  }

  // Concurrency queue
  {
    const a = await manager.create({ id: "q1" });
    const b = await manager.create({ id: "q2" });
    await assert.rejects(manager.create({ id: "q3" }), CapacityError);
    const queued = manager.create({ id: "q4" });
    await sleep(200);
    assert.equal(manager.queued, 1);
    await a.close();
    const c = await queued;
    assert.equal(c.id, "q4");
    await b.close();
    await c.close();
    step("max sessions: extra requests queue, time out with a capacity error, start when a slot frees");
  }

  // Session timeout and idle timeout
  {
    const s = await manager.create({ id: "short", timeout: 1 });
    await sleep(2200);
    assert.ok(s.closed);
    assert.equal(manager.history.get("short").status, "TIMED_OUT");
    const idleManager = new SessionManager({ headless: true, idleTimeoutSec: 1 });
    const idle = await idleManager.create({ id: "idle" });
    await sleep(2500);
    assert.ok(idle.closed, "idle session closed");
    await idleManager.closeAll();
    step("timeout closes with TIMED_OUT; idle sessions close on their own");
  }

  // Memory watchdog
  {
    const s = await manager.create({ id: "fat", memoryLimitMB: 1 });
    for (let i = 0; i < 30 && !s.closed; i++) await sleep(200);
    assert.ok(s.closed, "over-limit session closed");
    assert.equal(manager.history.get("fat").status, "ERROR");
    step("memory watchdog closes a session over its limit");
  }

  // Recording -> MP4
  if (await ffmpegPath()) {
    const s = await manager.create({ id: "video", headless: true });
    await s.run("recording_start", {});
    await s.run("navigate", { url: siteUrl });
    await sleep(800);
    await s.run("navigate", { url: siteUrl + "captcha" });
    await sleep(800);
    const stopped = await s.run("recording_stop", {});
    const recId = stopped.data?.id ?? stopped.text.match(/Recording (\S+)/)[1];
    const file = await recordingVideo(recId);
    const head = fs.readFileSync(file).subarray(4, 8).toString();
    assert.equal(head, "ftyp");
    await s.close();
    step(`recording exported to MP4 (${Math.round(fs.statSync(file).size / 1024)} KB)`);
  } else console.log("- skipped MP4 export: ffmpeg not found");

  // Fetch
  {
    const md = await webFetch({ url: siteUrl, format: "markdown" });
    assert.match(md.content, /# Features/);
    const raw = await webFetch({ url: siteUrl, format: "raw" });
    assert.match(raw.content, /<h1>Features<\/h1>/);
    step("fetch: markdown (rendered) and raw");
  }

  // Search (live network; soft-fails when offline)
  try {
    const r = await webSearch({ query: "playwright browser automation", numResults: 5 });
    assert.ok(r.results.length > 0);
    assert.match(r.results[0].url, /^https?:\/\//);
    step(`search (${process.env.BROWSERDOCK_SEARCH_PROVIDER ?? "duckduckgo"}): ${r.results.length} results, first ${new URL(r.results[0].url).host}`);
  } catch (err) {
    console.log(`- search skipped (network): ${err.message}`);
  }

  console.log("\nAll feature checks passed.");
} finally {
  await manager.closeAll();
  await closeRenderer();
  for (const s of [site, proxy, solver]) s.close();
  fs.rmSync(HOME, { recursive: true, force: true });
}
