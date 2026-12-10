#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { createRequire } from "node:module";
import { Command, Option } from "commander";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { LocalBackend, RemoteBackend, probe, type Backend } from "./backend.js";
import { createMcpServer, DEFAULT_SESSION } from "./mcp.js";
import { SessionManager, cleanError, type Isolation } from "./session.js";
import { startDaemon } from "./server.js";
import { ConfigStore, type Role } from "./config.js";
import { loadPlugins } from "./plugins.js";
import { removeStaleContainers, ensureImage, dockerAvailable } from "./isolation.js";
import { DEFAULT_HOST, DEFAULT_PORT, PROFILES_DIR, VERSION, baseUrl } from "./paths.js";
import type { ActionResult } from "./actions.js";
import { c, log } from "./log.js";

const require = createRequire(import.meta.url);
const program = new Command();

program
  .name("browserdock")
  .description("Open-source browser infrastructure for AI agents: MCP server, Browserbase-compatible API, CLI and live app.")
  .version(VERSION)
  .option("-p, --port <port>", "server port", (v) => Number(v), DEFAULT_PORT)
  .option("--url <url>", "talk to a browserdock server at this URL (env BROWSERDOCK_URL)")
  .option("--token <token>", "access token for a server with auth (env BROWSERDOCK_TOKEN)");

function serverUrl(): string {
  const opts = program.opts();
  return (opts.url ?? process.env.BROWSERDOCK_URL ?? baseUrl(opts.port)).replace(/\/+$/, "");
}
function token(): string | undefined {
  return program.opts().token ?? process.env.BROWSERDOCK_TOKEN;
}

function openInBrowser(url: string) {
  const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  execFile(cmd, args, () => {});
}

function onShutdown(fn: () => Promise<void>) {
  let done = false;
  const handler = async () => {
    if (done) return process.exit(1);
    done = true;
    log.info("shutting down…");
    await Promise.race([fn(), new Promise((r) => setTimeout(r, 8000))]);
    process.exit(0);
  };
  process.on("SIGINT", handler);
  process.on("SIGTERM", handler);
  process.on("unhandledRejection", (err) => log.error(`unhandled error: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`));
  return handler;
}

const collect = (value: string, prev: string[]) => [...prev, value];

type ManagerFlags = {
  headless?: boolean;
  isolation?: Isolation;
  containerRuntime?: string;
  maxSessions?: number;
  idleTimeout?: number;
  sessionTimeout?: number;
  maxSessionMemory?: number;
  proxy?: string;
  stealth?: boolean;
};

function managerFrom(opts: ManagerFlags, allowLocalFiles: boolean, remote = false) {
  return new SessionManager({
    headless: !!opts.headless,
    isolation: opts.isolation,
    containerRuntime: opts.containerRuntime ?? process.env.BROWSERDOCK_CONTAINER_RUNTIME,
    allowLocalFiles,
    maxSessions: opts.maxSessions,
    idleTimeoutSec: opts.idleTimeout ?? (remote ? 1800 : 0),
    defaultTimeoutSec: opts.sessionTimeout,
    maxSessionMemoryMB: opts.maxSessionMemory,
    defaultProxy: opts.proxy,
    stealth: opts.stealth,
  });
}

const num = (v: string) => Number(v);
function addLimitOptions(cmd: Command) {
  return cmd
    .option("--max-sessions <n>", "most browsers running at once; extra requests wait in a queue (default 10)", num)
    .option("--idle-timeout <seconds>", "close sessions nobody has used for this long (default off, 1800 with --remote)", num)
    .option("--session-timeout <seconds>", "default lifetime of a session (default unlimited)", num)
    .option("--max-session-memory <mb>", "close a session whose browser uses more memory than this", num)
    .option("--proxy <url>", "default proxy for sessions, e.g. http://user:pass@host:8080 (env BROWSERDOCK_PROXY)")
    .option("--no-stealth", "turn off stealth mode by default");
}

const serve = program
  .command("serve", { isDefault: true })
  .description("Start the browserdock server (app, REST API and MCP over HTTP)")
  .option("--host <host>", "interface to bind", DEFAULT_HOST)
  .option("--headless", "launch sessions without a visible window")
  .option("--open", "open the app in your browser")
  .addOption(new Option("--isolation <mode>", "default isolation for new sessions").choices(["local", "container"]).default("local"))
  .option("--container-runtime <runtime>", "Docker runtime for container sessions, e.g. runsc (gVisor) or kata (micro-VM)")
  .option("--remote", "self-hosted mode: bind 0.0.0.0, require tokens, run headless")
  .option("--auth", "require access tokens even on localhost")
  .option("--public-url <url>", "URL people use to reach this server (for share links)")
  .option("--plugin <path>", "load a plugin (repeatable)", collect, []);
addLimitOptions(serve).action(async (opts) => {
    const port = program.opts().port;
    const host = opts.remote && opts.host === DEFAULT_HOST ? "0.0.0.0" : opts.host;
    const auth = !!(opts.remote || opts.auth);
    if (await probe(baseUrl(port, host))) {
      log.info(`browserdock is already running at ${baseUrl(port, host)}/`);
      if (opts.open) openInBrowser(`${baseUrl(port, host)}/`);
      return;
    }
    const config = new ConfigStore();
    await loadPlugins([...config.plugins, ...opts.plugin]);
    const presetAdmin = process.env.BROWSERDOCK_ADMIN_TOKEN;
    if (auth && presetAdmin && config.ensureToken("admin (BROWSERDOCK_ADMIN_TOKEN)", "admin", presetAdmin)) {
      log.info("added the admin token from BROWSERDOCK_ADMIN_TOKEN");
    }
    if (auth && !config.listTokens().some((t) => t.role === "admin")) {
      const created = config.createToken("admin", "admin");
      log.info(`${c.yellow("created an admin token")} (shown once, keep it safe):\n\n    ${c.bold(created.token)}\n`);
    }
    const manager = managerFrom({ ...opts, headless: opts.headless || opts.remote }, !opts.remote, !!opts.remote);
    const daemon = await startDaemon(manager, { port, host, auth, publicUrl: opts.publicUrl, config });
    log.info(
      `${c.bold("browserdock")} ${VERSION} ready ${c.dim(`(${auth ? "auth on" : "local only, no auth"} · profiles in ${PROFILES_DIR})`)}`,
    );
    log.info(c.dim(`connect an agent: npx browserdock mcp  ·  or POST ${daemon.viewerUrl}mcp`));
    if (opts.open) openInBrowser(daemon.viewerUrl);
    onShutdown(async () => {
      await manager.closeAll();
      await daemon.close();
    });
  });

const mcpCmd = program
  .command("mcp")
  .description("Run as an MCP server over stdio (attaches to a running server, or starts one in-process)")
  .option("--headless", "launch sessions without a visible window")
  .addOption(new Option("--isolation <mode>", "default isolation for new sessions").choices(["local", "container"]))
  .option("--container-runtime <runtime>", "Docker runtime for container sessions")
  .option("--no-viewer", "do not start the app when running in-process")
  .option("--plugin <path>", "load a plugin (repeatable, in-process mode only)", collect, []);
addLimitOptions(mcpCmd).action(async (opts) => {
    const base = serverUrl();
    const explicitRemote = !!(program.opts().url ?? process.env.BROWSERDOCK_URL);
    let backend: Backend;
    let cleanup = async () => {};
    if (explicitRemote || (await probe(base))) {
      if (!(await probe(base))) fail(`No browserdock server at ${base}`);
      backend = new RemoteBackend(base, token());
      log.info(`MCP attached to browserdock at ${base}/`);
    } else {
      const config = new ConfigStore();
      await loadPlugins([...config.plugins, ...opts.plugin]);
      const manager = managerFrom(opts, true);
      let viewerUrl = `${base}/ (app disabled)`;
      let closeDaemon = async () => {};
      if (opts.viewer) {
        try {
          const daemon = await startDaemon(manager, { port: program.opts().port, host: DEFAULT_HOST, config });
          viewerUrl = daemon.viewerUrl;
          closeDaemon = daemon.close;
        } catch (err) {
          log.warn(`app unavailable: ${cleanError(err)}`);
        }
      }
      backend = new LocalBackend(manager, viewerUrl);
      cleanup = async () => {
        await manager.closeAll();
        await closeDaemon();
      };
      log.info(`MCP server running in-process · app ${viewerUrl}`);
    }
    const shutdown = onShutdown(cleanup);
    process.stdin.on("close", shutdown);
    const server = createMcpServer(backend);
    await server.connect(new StdioServerTransport());
  });

program
  .command("install")
  .description("Download Playwright's Chromium (optional if Chrome is already installed)")
  .option("--container", "build the Docker image used for container isolation instead")
  .action(async (opts) => {
    if (opts.container) {
      if (!(await dockerAvailable())) fail("Docker is not running");
      await ensureImage();
      return console.log("Container image ready.");
    }
    const cli = path.join(path.dirname(require.resolve("playwright-core/package.json")), "cli.js");
    const child = spawn(process.execPath, [cli, "install", "chromium"], { stdio: "inherit" });
    child.on("exit", (code) => process.exit(code ?? 0));
  });

program
  .command("cleanup")
  .description("Remove containers left behind by crashed container sessions")
  .action(async () => {
    await removeStaleContainers();
    console.log("Done.");
  });

function client() {
  return new RemoteBackend(serverUrl(), token());
}

async function ensureServer() {
  if (!(await probe(serverUrl()))) {
    fail(`browserdock is not running at ${serverUrl()}. Start it in another terminal with: npx browserdock serve`);
  }
}

function fail(message: string): never {
  process.stderr.write(`${c.red("error")} ${message}\n`);
  process.exit(1);
}

async function guard<T>(fn: () => Promise<T>): Promise<T> {
  await ensureServer();
  try {
    return await fn();
  } catch (err) {
    fail(cleanError(err));
  }
}

const sessionOption = () => new Option("-s, --session <id>", "session to use").default(DEFAULT_SESSION);

async function act(session: string, action: string, args: Record<string, unknown>) {
  return guard(async () => {
    const backend = client();
    if (session === DEFAULT_SESSION) await backend.ensureSession(session);
    return backend.run(session, action, args);
  });
}

function actionCommand(name: string, description: string) {
  return program.command(name).description(description).addOption(sessionOption()).option("--json", "print raw JSON result");
}

function print(result: ActionResult, json?: boolean) {
  if (json) {
    const { image, ...rest } = result;
    process.stdout.write(JSON.stringify(image ? { ...rest, image: { mimeType: image.mimeType, bytes: image.data.length } } : rest, null, 2) + "\n");
  } else process.stdout.write(result.text + "\n");
}

program
  .command("start")
  .description("Start a browser session")
  .option("--id <id>", "session id (default: random)")
  .option("--profile <name>", "persistent profile to use (keeps cookies and logins)")
  .option("--no-persist", "use the profile's logins but don't save changes back")
  .option("--headless", "no visible window")
  .addOption(new Option("--isolation <mode>").choices(["local", "container"]))
  .option("--record", "record the session")
  .option("--proxy <url>", "proxy, e.g. http://user:pass@host:8080 or socks5://host:1080")
  .option("--user-agent <ua>")
  .option("--locale <locale>", "e.g. de-DE")
  .option("--timezone <tz>", "e.g. Europe/Berlin")
  .option("--geo <lat,lon>", "geolocation, e.g. 52.52,13.40")
  .option("--viewport <WxH>", "e.g. 1440x900")
  .option("--extension <id>", "load an uploaded extension (repeatable)", collect, [])
  .option("--block-ads", "block ad and tracker hosts")
  .option("--allow-domain <domain>", "only allow navigation to this domain (repeatable)", collect, [])
  .option("--solve-captchas", "solve CAPTCHAs automatically")
  .option("--no-stealth", "turn off stealth mode")
  .option("--timeout <seconds>", "close the session after this long", num)
  .action(async (opts) => {
    const [lat, lon] = opts.geo ? String(opts.geo).split(",").map(Number) : [];
    const [w, hgt] = opts.viewport ? String(opts.viewport).split("x").map(Number) : [];
    const s = await guard(() =>
      client().createSession({
        id: opts.id,
        profile: opts.profile,
        persist: opts.persist,
        headless: opts.headless,
        isolation: opts.isolation,
        record: opts.record,
        proxy: opts.proxy,
        userAgent: opts.userAgent,
        locale: opts.locale,
        timezone: opts.timezone,
        geolocation: opts.geo ? { latitude: lat, longitude: lon } : undefined,
        viewport: opts.viewport ? { width: w, height: hgt } : undefined,
        extensions: opts.extension.length ? opts.extension : undefined,
        blockAds: opts.blockAds,
        allowedDomains: opts.allowDomain.length ? opts.allowDomain : undefined,
        solveCaptchas: opts.solveCaptchas,
        stealth: opts.stealth,
        timeout: opts.timeout,
      }),
    );
    console.log(`${s.id}\t${s.profile ? `profile:${s.profile}` : "ephemeral"}\t${s.isolation}\t${serverUrl()}/#/live/${s.id}`);
  });

program
  .command("connect")
  .description("Print the CDP URL to connect Playwright, Puppeteer or Selenium to a session")
  .argument("[id]", "session id", DEFAULT_SESSION)
  .action(async (id) => {
    const info = await guard(async () => {
      if (id === DEFAULT_SESSION) await client().ensureSession(id);
      return client().raw<{ connectUrl: string; seleniumRemoteUrl: string }>("GET", `/api/sessions/${encodeURIComponent(id)}/connect`);
    });
    console.log(info.connectUrl);
    console.error(c.dim(`Playwright: chromium.connectOverCDP(url) · Puppeteer: puppeteer.connect({ browserWSEndpoint: url })`));
    console.error(c.dim(`Selenium remote URL: ${info.seleniumRemoteUrl}`));
  });

program
  .command("fetch")
  .description("Fetch a URL without a session (markdown renders it in a headless browser)")
  .argument("<url>")
  .addOption(new Option("--format <format>").choices(["markdown", "raw", "json"]).default("markdown"))
  .action(async (url, opts) => {
    const r = await guard(() => client().fetch({ url, format: opts.format }));
    process.stdout.write((typeof r.content === "string" ? r.content : JSON.stringify(r.content, null, 2)) + "\n");
  });

program
  .command("search")
  .description("Search the web")
  .argument("<query...>")
  .option("-n, --num <n>", "number of results", num, 10)
  .action(async (query: string[], opts) => {
    const r = await guard(() => client().search({ query: query.join(" "), numResults: opts.num }));
    r.results.forEach((x, i) => console.log(`${i + 1}. ${x.title}\n   ${x.url}${x.excerpts?.[0] ? `\n   ${c.dim(x.excerpts[0])}` : ""}`));
  });

const extension = program.command("extension").description("Manage Chrome extensions for sessions");
extension
  .command("upload")
  .argument("<zip>", "zip of an unpacked extension (with manifest.json)")
  .action(async (zip) => {
    const form = new FormData();
    form.append("file", new Blob([fs.readFileSync(zip)]), path.basename(zip));
    const rec = await guard(async () => {
      const res = await fetch(`${serverUrl()}/v1/extensions`, {
        method: "POST",
        headers: token() ? { authorization: `Bearer ${token()}` } : {},
        body: form,
      });
      const json = (await res.json()) as { id: string; error?: string };
      if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`);
      return json;
    });
    console.log(rec.id);
    console.error(c.dim(`start a session with it: browserdock start --extension ${rec.id}`));
  });

program
  .command("export")
  .description("Export a recording as an MP4 video (needs ffmpeg)")
  .argument("<recording>")
  .option("-o, --out <file>", "output file")
  .action(async (id, opts) => {
    await ensureServer();
    const res = await fetch(`${serverUrl()}/api/recordings/${encodeURIComponent(id)}/video.mp4`, {
      headers: token() ? { authorization: `Bearer ${token()}` } : {},
    });
    if (!res.ok) fail(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`);
    const out = opts.out ?? `browserdock-${id}.mp4`;
    fs.writeFileSync(out, Buffer.from(await res.arrayBuffer()));
    console.log(`Saved ${path.resolve(out)}`);
  });

program
  .command("sessions")
  .alias("ls")
  .description("List running sessions")
  .action(async () => {
    const sessions = await guard(() => client().listSessions());
    if (!sessions.length) return console.log("No running sessions.");
    for (const s of sessions) {
      console.log(
        `${s.id}\t${s.profile ? `profile:${s.profile}` : "ephemeral"}\t${s.isolation}\t${s.tabs.length} tab(s)${s.recording ? "\t● rec" : ""}\t${s.url}`,
      );
    }
  });

program
  .command("stop")
  .description("Stop a session (default: the default session)")
  .argument("[id]", "session id", DEFAULT_SESSION)
  .action(async (id) => {
    await guard(() => client().closeSession(id));
    console.log(`Stopped ${id}`);
  });

program
  .command("profiles")
  .description("List saved persistent profiles")
  .action(async () => {
    const profiles = (await probe(serverUrl())) ? await guard(() => client().listProfiles()) : null;
    if (profiles) {
      if (!profiles.length) return console.log(`No profiles yet (${PROFILES_DIR})`);
      for (const p of profiles) console.log(`${p.name}\t${(p.size / 1024 / 1024).toFixed(1)} MB${p.inUse ? `\tin use by ${p.inUse}` : ""}`);
      return;
    }
    const dirs = fs.existsSync(PROFILES_DIR) ? fs.readdirSync(PROFILES_DIR) : [];
    console.log(dirs.length ? dirs.join("\n") : `No profiles yet (${PROFILES_DIR})`);
  });

program
  .command("logs")
  .description("Show the action log of a session")
  .addOption(sessionOption())
  .action(async (opts) => {
    for (const e of await guard(() => client().logs(opts.session))) {
      console.log(`${e.ts.slice(11, 19)} ${e.ok ? "ok  " : "FAIL"} ${e.action} ${e.summary} (${e.ms}ms)${e.error ? ` — ${e.error}` : ""}`);
    }
  });

actionCommand("open", "Navigate to a URL")
  .argument("<url>")
  .action(async (url, opts) => print(await act(opts.session, "navigate", { url }), opts.json));

actionCommand("snapshot", "List interactive elements with refs (e1, e2, …)")
  .option("--limit <n>", "max elements", (v) => Number(v))
  .action(async (opts) => print(await act(opts.session, "snapshot", { limit: opts.limit }), opts.json));

actionCommand("click", "Click an element (ref, CSS or Playwright selector)")
  .argument("<target>")
  .option("--double", "double-click")
  .action(async (target, opts) => print(await act(opts.session, "click", { target, double: opts.double }), opts.json));

actionCommand("type", "Type text into an element")
  .argument("<target>")
  .argument("<text>")
  .option("--submit", "press Enter afterwards")
  .option("--append", "append keystrokes instead of replacing the content")
  .action(async (target, text, opts) =>
    print(await act(opts.session, "type", { target, text, submit: opts.submit, clear: opts.append ? false : undefined }), opts.json),
  );

actionCommand("press", "Press a key, e.g. Enter or Meta+A")
  .argument("<key>")
  .action(async (key, opts) => print(await act(opts.session, "press", { key }), opts.json));

actionCommand("hover", "Hover an element")
  .argument("<target>")
  .action(async (target, opts) => print(await act(opts.session, "hover", { target }), opts.json));

actionCommand("select", "Choose an option in a <select>")
  .argument("<target>")
  .argument("<value>")
  .action(async (target, value, opts) => print(await act(opts.session, "select", { target, value }), opts.json));

actionCommand("scroll", "Scroll the page")
  .argument("[direction]", "down | up | top | bottom", "down")
  .option("--amount <px>", "pixels", (v) => Number(v))
  .action(async (direction, opts) => print(await act(opts.session, "scroll", { direction, amount: opts.amount }), opts.json));

actionCommand("text", "Print the page text (or an element's)")
  .argument("[target]")
  .option("--html", "print HTML instead")
  .option("--links", "print links instead")
  .option("--max <chars>", "truncate output", (v) => Number(v))
  .action(async (target, opts) =>
    print(
      await act(opts.session, "extract", { target, format: opts.html ? "html" : opts.links ? "links" : "text", max_chars: opts.max }),
      opts.json,
    ),
  );

actionCommand("screenshot", "Save a PNG screenshot")
  .option("-o, --out <file>", "output file", "screenshot.png")
  .option("--full", "capture the full page")
  .option("--target <target>", "capture one element")
  .action(async (opts) => {
    const result = await act(opts.session, "screenshot", { full_page: opts.full, target: opts.target });
    if (!result.image) fail("no image returned");
    fs.writeFileSync(opts.out, Buffer.from(result.image.data, "base64"));
    console.log(`Saved ${path.resolve(opts.out)}`);
  });

actionCommand("wait", "Wait for an element, text, URL, load state or time")
  .option("--target <target>")
  .option("--state <state>", "visible | hidden | attached | detached")
  .option("--text <text>")
  .option("--url <fragment>")
  .option("--load <state>", "load | domcontentloaded | networkidle")
  .option("--ms <ms>", "sleep", (v) => Number(v))
  .option("--timeout <ms>", "timeout", (v) => Number(v))
  .action(async (opts) =>
    print(
      await act(opts.session, "wait", {
        target: opts.target,
        state: opts.state,
        text: opts.text,
        url: opts.url,
        load_state: opts.load,
        ms: opts.ms,
        timeout_ms: opts.timeout,
      }),
      opts.json,
    ),
  );

actionCommand("info", "Show the current URL, title and tabs").action(async (opts) => print(await act(opts.session, "info", {}), opts.json));

actionCommand("eval", "Evaluate a JavaScript expression in the page")
  .argument("<expression>")
  .action(async (expression, opts) => print(await act(opts.session, "evaluate", { expression }), opts.json));

for (const [name, description] of [
  ["back", "Go back"],
  ["forward", "Go forward"],
  ["reload", "Reload the page"],
] as const) {
  actionCommand(name, description).action(async (opts) => print(await act(opts.session, name, {}), opts.json));
}

const tab = program.command("tab").description("Work with tabs");
tab
  .command("list")
  .addOption(sessionOption())
  .action(async (opts) => print(await act(opts.session, "tabs", {})));
tab
  .command("new")
  .argument("[url]")
  .addOption(sessionOption())
  .action(async (url, opts) => print(await act(opts.session, "tab_new", { url })));
tab
  .command("switch")
  .argument("<tab>", "tab id (t2) or index")
  .addOption(sessionOption())
  .action(async (t, opts) => print(await act(opts.session, "tab_switch", { tab: t })));
tab
  .command("close")
  .argument("[tab]")
  .addOption(sessionOption())
  .action(async (t, opts) => print(await act(opts.session, "tab_close", { tab: t })));

actionCommand("upload", "Attach local files to a file input")
  .argument("<target>")
  .argument("<files...>")
  .action(async (target, files: string[], opts) => {
    const local = !program.opts().url && !process.env.BROWSERDOCK_URL;
    const names = local ? files.map((f) => path.resolve(f)) : [];
    if (!local) {
      for (const file of files) {
        const name = path.basename(file);
        await guard(async () => {
          const res = await fetch(`${serverUrl()}/api/sessions/${encodeURIComponent(opts.session)}/files?name=${encodeURIComponent(name)}`, {
            method: "POST",
            headers: token() ? { authorization: `Bearer ${token()}` } : {},
            body: fs.readFileSync(file),
          });
          if (!res.ok) throw new Error(((await res.json()) as { error: string }).error);
        });
        names.push(name);
      }
    }
    print(await act(opts.session, "upload", { target, files: names }), opts.json);
  });

actionCommand("console", "Show browser console messages")
  .option("--errors", "only errors")
  .action(async (opts) => print(await act(opts.session, "console_logs", { level: opts.errors ? "error" : undefined }), opts.json));

actionCommand("downloads", "List files downloaded in a session").action(async (opts) =>
  print(await act(opts.session, "downloads", {}), opts.json),
);

actionCommand("network", "Block URLs or resource types, add headers, go offline")
  .option("--block <pattern>", "URL pattern to block (repeatable)", collect, [])
  .option("--block-type <type>", "resource type to block: image, media, font, … (repeatable)", collect, [])
  .option("--header <name:value>", "extra request header (repeatable)", collect, [])
  .option("--offline", "go offline")
  .option("--online", "go back online")
  .option("--clear", "reset all rules first")
  .action(async (opts) => {
    const headers = Object.fromEntries(
      (opts.header as string[]).map((h) => {
        const i = h.indexOf(":");
        return [h.slice(0, i).trim(), h.slice(i + 1).trim()];
      }),
    );
    print(
      await act(opts.session, "network", {
        block: opts.block.length ? opts.block : undefined,
        block_types: opts.blockType.length ? opts.blockType : undefined,
        headers: Object.keys(headers).length ? headers : undefined,
        offline: opts.offline ? true : opts.online ? false : undefined,
        clear: opts.clear,
      }),
      opts.json,
    );
  });

actionCommand("requests", "Show recent network requests")
  .option("--filter <text>")
  .option("--type <type>")
  .option("--failed", "only failed requests")
  .option("--limit <n>", "", (v) => Number(v))
  .action(async (opts) =>
    print(
      await act(opts.session, "network_log", { filter: opts.filter, type: opts.type, failed_only: opts.failed, limit: opts.limit }),
      opts.json,
    ),
  );

const record = program.command("record").description("Record sessions");
record
  .command("start")
  .addOption(sessionOption())
  .action(async (opts) => print(await act(opts.session, "recording_start", {})));
record
  .command("stop")
  .addOption(sessionOption())
  .action(async (opts) => print(await act(opts.session, "recording_stop", {})));

program
  .command("recordings")
  .description("List saved recordings")
  .action(async () => {
    const list = await guard(() => client().raw<{ id: string; sessionId: string; durationMs: number; frames: number; title: string; url: string }[]>("GET", "/api/recordings"));
    if (!list.length) return console.log("No recordings yet.");
    for (const r of list) console.log(`${r.id}\t${r.sessionId}\t${Math.round(r.durationMs / 1000)}s\t${r.frames} frames\t${serverUrl()}/#/recordings/${r.id}`);
  });

actionCommand("run", "Run any action, including plugin actions, with JSON arguments")
  .argument("<action>")
  .argument("[json]", "arguments as JSON", "{}")
  .action(async (action, json, opts) => {
    let args: Record<string, unknown>;
    try {
      args = JSON.parse(json);
    } catch {
      fail("Arguments must be valid JSON");
    }
    print(await act(opts.session, action, args), opts.json);
  });

program
  .command("share")
  .description("Create a link that lets someone watch (or control) a session")
  .argument("[session]", "session id", DEFAULT_SESSION)
  .option("--control", "let them control the browser, not just watch")
  .option("--ttl <hours>", "link lifetime in hours", (v) => Number(v), 24)
  .action(async (sessionId, opts) => {
    const share = await guard(() =>
      client().raw<{ url: string; expiresAt: string }>("POST", "/api/shares", { sessionId, control: !!opts.control, ttlHours: opts.ttl }),
    );
    console.log(share.url);
    console.log(c.dim(`${opts.control ? "control" : "view-only"} · expires ${share.expiresAt}`));
  });

const tokens = program.command("token").description("Manage access tokens (stored in ~/.browserdock/config.json)");
tokens
  .command("create")
  .argument("<name>")
  .addOption(new Option("--role <role>").choices(["admin", "operator", "viewer"]).default("operator"))
  .action((name, opts) => {
    const created = new ConfigStore().createToken(name, opts.role as Role);
    console.log(created.token);
    console.error(c.dim(`${created.name} (${created.role}) · id ${created.id} · shown once`));
  });
tokens.command("list").action(() => {
  const list = new ConfigStore().listTokens();
  if (!list.length) return console.log("No tokens.");
  for (const t of list) console.log(`${t.id}\t${t.name}\t${t.role}\tcreated ${t.createdAt.slice(0, 10)}${t.lastUsedAt ? `\tlast used ${t.lastUsedAt.slice(0, 16)}` : ""}`);
});
tokens
  .command("revoke")
  .argument("<id>")
  .action((id) => {
    try {
      new ConfigStore().revokeToken(id);
      console.log(`Revoked ${id}`);
    } catch (err) {
      fail(cleanError(err));
    }
  });

program
  .command("plugins")
  .description("List loaded plugins and actions on the running server")
  .action(async () => {
    const info = await guard(() => client().raw<{ plugins: { name: string; source: string; actions: string[]; hooks: string[] }[] }>("GET", "/api/info"));
    if (!info.plugins.length) return console.log("No plugins loaded.");
    for (const p of info.plugins) console.log(`${p.name}\t${p.source}\tactions: ${p.actions.join(", ") || "-"}\thooks: ${p.hooks.join(", ") || "-"}`);
  });

program.parseAsync().catch((err) => fail(cleanError(err)));
