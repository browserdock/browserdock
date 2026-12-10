// Container isolation (needs Docker). Skips cleanly when Docker isn't running.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

try {
  execFileSync("docker", ["version", "--format", "{{.Server.Version}}"], { stdio: "ignore" });
} catch {
  console.log("- Docker is not running, skipping container tests");
  process.exit(0);
}

process.env.BROWSERDOCK_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "bd-container-"));
const { SessionManager } = await import("../dist/index.js");
const step = (name) => console.log(`✓ ${name}`);
const manager = new SessionManager({ headless: true });
const running = () => execFileSync("docker", ["ps", "-q", "--filter", "label=browserdock=1"]).toString().trim().split("\n").filter(Boolean);
const before = new Set(running());

try {
  const a = await manager.create({ id: "boxed", isolation: "container", profile: "boxed-profile" });
  const ua = (await a.run("evaluate", { expression: "navigator.userAgent" })).text;
  assert.match(ua, /Linux/);
  step(`browser runs inside the container (${ua.match(/Chrome\/[\d.]+/)[0]}, Linux)`);

  await a.run("navigate", { url: "https://example.com" });
  await a.run("evaluate", { expression: "document.cookie = 'kept=1; max-age=3600'; localStorage.setItem('k', 'v'); 1" });
  let frames = 0;
  a.on("frame", () => frames++);
  await a.acquireScreencast();
  await a.run("reload", {});
  await new Promise((r) => setTimeout(r, 800));
  await a.releaseScreencast();
  assert.ok(frames > 0);
  step("live screencast works through the container");

  const { chromium } = await import("playwright-core");
  const external = await chromium.connectOverCDP(a.cdpUrl);
  assert.equal(await external.contexts()[0].pages()[0].evaluate(() => location.hostname), "example.com");
  await external.close();
  assert.ok(!a.closed, "external client disconnect leaves the session running");
  step("external Playwright attaches to the container browser over CDP");

  const file = path.join(process.env.BROWSERDOCK_HOME, "note.txt");
  fs.writeFileSync(file, "from the host");
  await a.run("navigate", { url: "data:text/html,<input type=file id=f onchange=\"document.title=this.files[0].name\">" });
  await a.run("upload", { target: "#f", files: [file] });
  assert.equal((await a.run("info", {})).data.title, "note.txt");
  step("uploads stream host files into the container");

  await manager.close("boxed");
  const b = await manager.create({ id: "boxed2", isolation: "container", profile: "boxed-profile" });
  await b.run("navigate", { url: "https://example.com" });
  const restored = (await b.run("evaluate", { expression: "document.cookie + '|' + localStorage.getItem('k')" })).text;
  assert.equal(restored, "kept=1|v");
  step("persistent profile survives container restarts");
  await manager.close("boxed2");

  assert.deepEqual(running().filter((id) => !before.has(id)), []);
  step("containers are removed when sessions stop");
  console.log("\nAll container checks passed.");
} finally {
  await manager.closeAll();
  fs.rmSync(process.env.BROWSERDOCK_HOME, { recursive: true, force: true });
}
