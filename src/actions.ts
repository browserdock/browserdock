import { z } from "zod";
import type { Locator } from "playwright-core";
import type { Session } from "./session.js";
import { MARKDOWN_SCRIPT } from "./markdown.js";

export type ActionResult = {
  text: string;
  data?: Record<string, unknown>;
  image?: { data: string; mimeType: string };
};

type Shape = z.ZodRawShape;
export type ActionDef<S extends Shape> = {
  description: string;
  schema: S;
  readOnly?: boolean;
  handler: (session: Session, args: z.infer<z.ZodObject<S>>) => Promise<ActionResult>;
};

function define<S extends Shape>(def: ActionDef<S>) {
  return def;
}

const target = z
  .string()
  .describe(
    'Element to act on: a ref from `snapshot` (e.g. "e12"), a CSS selector ("#login"), or a Playwright selector ("text=Sign in", "role=button[name=\\"Submit\\"]").',
  );

const timeout = z.number().int().positive().max(120_000).optional().describe("Timeout in milliseconds");

function locate(session: Session, selector: string): Locator {
  const trimmed = selector.trim();
  if (/^@?e\d+$/.test(trimmed)) {
    return session.page.locator(`[data-bd-ref="${trimmed.replace(/^@/, "")}"]`).first();
  }
  return session.page.locator(trimmed).first();
}

async function ensureExists(session: Session, selector: string, locator: Locator) {
  if (/^@?e\d+$/.test(selector.trim()) && (await locator.count()) === 0) {
    throw new Error(`Ref "${selector}" is not on the page anymore. Call snapshot again to get fresh refs.`);
  }
}

function normalizeUrl(url: string) {
  const trimmed = url.trim();
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(trimmed)) return `http://${trimmed}`;
  return `https://${trimmed}`;
}

async function pageState(session: Session) {
  const page = session.page;
  let title = "";
  try {
    title = await page.title();
  } catch {}
  return { url: page.url(), title };
}

async function settle(session: Session) {
  try {
    await session.page.waitForLoadState("domcontentloaded", { timeout: 3000 });
  } catch {}
}

async function describeState(session: Session, prefix: string): Promise<ActionResult> {
  await settle(session);
  const state = await pageState(session);
  return { text: `${prefix}\nPage: ${state.title || "(untitled)"} — ${state.url}`, data: state };
}

const SNAPSHOT_SCRIPT = (limit: number) => {
  const INTERACTIVE =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],' +
    "[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch]," +
    "[role=combobox],[role=textbox],[role=searchbox],[role=slider],[onclick],[tabindex]:not([tabindex='-1'])";
  document.querySelectorAll("[data-bd-ref]").forEach((el) => el.removeAttribute("data-bd-ref"));
  const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
  const clip = (s: string, n = 80) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
  const roleOf = (el: Element) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a") return "link";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "summary") return "button";
    if (tag === "input") {
      const type = (el.getAttribute("type") ?? "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(type)) return "button";
      if (["checkbox", "radio", "range"].includes(type)) return type === "range" ? "slider" : type;
      if (type === "search") return "searchbox";
      return "textbox";
    }
    if ((el as HTMLElement).isContentEditable) return "textbox";
    return tag;
  };
  const nameOf = (el: Element) => {
    const aria = el.getAttribute("aria-label");
    if (aria) return clean(aria);
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const text = labelledby
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ");
      if (clean(text)) return clean(text);
    }
    const id = el.getAttribute("id");
    if (id) {
      const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
      if (label && clean(label.textContent)) return clean(label.textContent);
    }
    const wrapping = el.closest("label");
    if (wrapping && wrapping !== el && clean(wrapping.textContent)) return clean(wrapping.textContent);
    const text = clean((el as HTMLElement).innerText);
    if (text) return text;
    for (const attr of ["placeholder", "title", "alt", "name"]) {
      const v = el.getAttribute(attr);
      if (v) return clean(v);
    }
    const img = el.querySelector("img[alt]");
    if (img) return clean(img.getAttribute("alt"));
    return "";
  };
  const visible = (el: Element) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
  };
  const lines: string[] = [];
  let n = 0;
  let skipped = 0;
  const vh = window.innerHeight;
  for (const el of Array.from(document.querySelectorAll(INTERACTIVE))) {
    if (!visible(el)) continue;
    if (n >= limit) {
      skipped++;
      continue;
    }
    const ref = `e${++n}`;
    el.setAttribute("data-bd-ref", ref);
    const role = roleOf(el);
    const parts = [`[${ref}]`, role];
    const name = nameOf(el);
    if (name) parts.push(JSON.stringify(clip(name)));
    const input = el as HTMLInputElement;
    if ("value" in input && typeof input.value === "string" && input.value && !["button", "submit"].includes(input.type)) {
      parts.push(`value=${JSON.stringify(clip(input.type === "password" ? "•••" : input.value, 40))}`);
    }
    if (role === "checkbox" || role === "radio") parts.push(input.checked ? "checked" : "unchecked");
    if ((el as HTMLButtonElement).disabled) parts.push("disabled");
    if (el.tagName === "A") {
      const href = el.getAttribute("href") ?? "";
      if (href && !href.startsWith("javascript:")) parts.push(`→ ${clip(href, 60)}`);
    }
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > vh) parts.push("(offscreen)");
    lines.push(parts.join(" "));
  }
  const headings = Array.from(document.querySelectorAll("h1,h2,h3"))
    .filter(visible)
    .slice(0, 15)
    .map((h) => `${h.tagName.toLowerCase()}: ${clip(clean((h as HTMLElement).innerText), 100)}`);
  return { lines, headings, skipped, scrollY: Math.round(window.scrollY), scrollHeight: document.documentElement.scrollHeight, vh };
};

export const ACTIONS = {
  navigate: define({
    description: "Open a URL in the browser and wait for the page to load.",
    schema: {
      url: z.string().describe("URL to open. https:// is added if no scheme is given."),
      wait_until: z.enum(["load", "domcontentloaded", "networkidle", "commit"]).optional(),
      timeout_ms: timeout,
    },
    async handler(session, args) {
      const url = normalizeUrl(args.url);
      const response = await session.page.goto(url, {
        waitUntil: args.wait_until ?? "domcontentloaded",
        timeout: args.timeout_ms,
      });
      const state = await pageState(session);
      const status = response?.status();
      return {
        text: `Navigated to ${state.url}${status ? ` (HTTP ${status})` : ""}\nTitle: ${state.title || "(untitled)"}`,
        data: { ...state, status: status ?? null },
      };
    },
  }),

  back: define({
    description: "Go back in browser history.",
    schema: {},
    async handler(session) {
      await session.page.goBack({ waitUntil: "domcontentloaded" });
      return describeState(session, "Went back.");
    },
  }),

  forward: define({
    description: "Go forward in browser history.",
    schema: {},
    async handler(session) {
      await session.page.goForward({ waitUntil: "domcontentloaded" });
      return describeState(session, "Went forward.");
    },
  }),

  reload: define({
    description: "Reload the current page.",
    schema: {},
    async handler(session) {
      await session.page.reload({ waitUntil: "domcontentloaded" });
      return describeState(session, "Reloaded.");
    },
  }),

  snapshot: define({
    description:
      "List the interactive elements on the page (links, buttons, inputs...) with short refs like e12 that can be passed as `target` to click/type/hover/select. Call again after the page changes; refs are refreshed each time.",
    readOnly: true,
    schema: {
      limit: z.number().int().positive().max(1000).optional().describe("Max elements to list (default 250)"),
    },
    async handler(session, args) {
      const result = await session.page.evaluate(SNAPSHOT_SCRIPT, args.limit ?? 250);
      const state = await pageState(session);
      const out = [
        `Page: ${state.title || "(untitled)"} — ${state.url}`,
        `Scroll: ${result.scrollY}/${Math.max(0, result.scrollHeight - result.vh)}px`,
      ];
      if (result.headings.length) out.push("", "Headings:", ...result.headings.map((h) => `  ${h}`));
      out.push("", `Interactive elements (${result.lines.length}):`, ...result.lines.map((l) => `  ${l}`));
      if (result.skipped) out.push(`  … ${result.skipped} more not shown (raise limit)`);
      return { text: out.join("\n"), data: { ...state, elements: result.lines.length } };
    },
  }),

  click: define({
    description: "Click an element.",
    schema: {
      target,
      button: z.enum(["left", "right", "middle"]).optional(),
      double: z.boolean().optional().describe("Double-click instead of single click"),
      timeout_ms: timeout,
    },
    async handler(session, args) {
      const locator = locate(session, args.target);
      await ensureExists(session, args.target, locator);
      const opts = { button: args.button, timeout: args.timeout_ms };
      const popup = session.context.waitForEvent("page", { timeout: 1500 }).catch(() => null);
      if (args.double) await locator.dblclick(opts);
      else await locator.click(opts);
      const opened = await Promise.race([popup, new Promise<null>((r) => setTimeout(() => r(null), 600))]);
      return describeState(session, opened ? `Clicked ${args.target}; it opened a new tab.` : `Clicked ${args.target}.`);
    },
  }),

  type: define({
    description: "Type text into an input, textarea or contenteditable element.",
    schema: {
      target,
      text: z.string().describe("Text to enter"),
      clear: z.boolean().optional().describe("Replace existing content (default true). Set false to append keystrokes."),
      submit: z.boolean().optional().describe("Press Enter afterwards"),
      timeout_ms: timeout,
    },
    async handler(session, args) {
      const locator = locate(session, args.target);
      await ensureExists(session, args.target, locator);
      if (args.clear === false) await locator.pressSequentially(args.text, { delay: 20, timeout: args.timeout_ms });
      else await locator.fill(args.text, { timeout: args.timeout_ms });
      if (args.submit) await locator.press("Enter");
      return describeState(session, `Typed ${args.text.length} chars into ${args.target}${args.submit ? " and pressed Enter" : ""}.`);
    },
  }),

  press: define({
    description: 'Press a key or key combination, e.g. "Enter", "Escape", "ArrowDown", "Meta+A".',
    schema: {
      key: z.string(),
      target: target.optional(),
    },
    async handler(session, args) {
      if (args.target) await locate(session, args.target).press(args.key);
      else await session.page.keyboard.press(args.key);
      return describeState(session, `Pressed ${args.key}.`);
    },
  }),

  hover: define({
    description: "Move the mouse over an element.",
    schema: { target, timeout_ms: timeout },
    async handler(session, args) {
      const locator = locate(session, args.target);
      await ensureExists(session, args.target, locator);
      await locator.hover({ timeout: args.timeout_ms });
      return { text: `Hovering ${args.target}.` };
    },
  }),

  select: define({
    description: "Choose an option in a <select> element by value or label.",
    schema: { target, value: z.union([z.string(), z.array(z.string())]) },
    async handler(session, args) {
      const locator = locate(session, args.target);
      await ensureExists(session, args.target, locator);
      const values = Array.isArray(args.value) ? args.value : [args.value];
      let chosen: string[];
      try {
        chosen = await locator.selectOption(values, { timeout: 5000 });
      } catch {
        chosen = await locator.selectOption(values.map((label) => ({ label })));
      }
      return { text: `Selected ${chosen.join(", ")} in ${args.target}.` };
    },
  }),

  scroll: define({
    description: "Scroll the page, or scroll an element into view.",
    schema: {
      direction: z.enum(["down", "up", "top", "bottom"]).optional().describe("Default: down"),
      amount: z.number().int().positive().optional().describe("Pixels to scroll (default: one viewport)"),
      target: target.optional().describe("Scroll this element into view instead"),
    },
    async handler(session, args) {
      if (args.target) {
        await locate(session, args.target).scrollIntoViewIfNeeded();
        return { text: `Scrolled ${args.target} into view.` };
      }
      const pos = await session.page.evaluate(
        ({ direction, amount }) => {
          const step = amount ?? window.innerHeight * 0.85;
          if (direction === "top") window.scrollTo(0, 0);
          else if (direction === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
          else window.scrollBy(0, direction === "up" ? -step : step);
          return { y: Math.round(window.scrollY), max: document.documentElement.scrollHeight - window.innerHeight };
        },
        { direction: args.direction ?? "down", amount: args.amount },
      );
      return { text: `Scrolled ${args.direction ?? "down"}. Position ${pos.y}/${Math.max(0, pos.max)}px.`, data: pos };
    },
  }),

  screenshot: define({
    description: "Capture a PNG screenshot of the viewport, the full page, or one element.",
    readOnly: true,
    schema: {
      full_page: z.boolean().optional(),
      target: target.optional().describe("Capture only this element"),
    },
    async handler(session, args) {
      const buffer = args.target
        ? await locate(session, args.target).screenshot()
        : await session.page.screenshot({ fullPage: args.full_page ?? false });
      const state = await pageState(session);
      return {
        text: `Screenshot of ${state.url} (${Math.round(buffer.length / 1024)} KB)`,
        data: state,
        image: { data: buffer.toString("base64"), mimeType: "image/png" },
      };
    },
  }),

  extract: define({
    description: "Get the readable text, HTML, or links of the page or of one element.",
    readOnly: true,
    schema: {
      target: target.optional().describe("Limit extraction to this element (default: whole page)"),
      format: z.enum(["text", "html", "links"]).optional().describe("Default: text"),
      max_chars: z.number().int().positive().optional().describe("Truncate output (default 20000)"),
    },
    async handler(session, args) {
      const format = args.format ?? "text";
      const max = args.max_chars ?? 20_000;
      const locator = args.target ? locate(session, args.target) : session.page.locator("body");
      let content: string;
      if (format === "html") content = await locator.evaluate((el) => el.outerHTML);
      else if (format === "links") {
        const links = await locator.evaluate((el) =>
          Array.from(el.querySelectorAll("a[href]"))
            .map((a) => ({ text: (a as HTMLElement).innerText.replace(/\s+/g, " ").trim(), href: (a as HTMLAnchorElement).href }))
            .filter((l) => l.href && !l.href.startsWith("javascript:")),
        );
        content = links.map((l) => `- [${l.text || l.href}](${l.href})`).join("\n");
      } else content = (await locator.innerText()).replace(/\n{3,}/g, "\n\n").trim();
      const truncated = content.length > max;
      if (truncated) content = content.slice(0, max) + `\n…[truncated ${content.length - max} chars]`;
      const state = await pageState(session);
      return { text: content || "(empty)", data: { ...state, format, truncated } };
    },
  }),

  wait: define({
    description:
      "Wait for an element, text, URL, load state, or a fixed time. Provide one of target, text, url, load_state or ms.",
    schema: {
      target: target.optional(),
      state: z.enum(["visible", "hidden", "attached", "detached"]).optional().describe("For target (default visible)"),
      text: z.string().optional().describe("Wait until this text is visible on the page"),
      url: z.string().optional().describe("Wait until the URL contains this string"),
      load_state: z.enum(["load", "domcontentloaded", "networkidle"]).optional(),
      ms: z.number().int().positive().max(60_000).optional().describe("Sleep for this many milliseconds"),
      timeout_ms: timeout,
    },
    async handler(session, args) {
      const page = session.page;
      const t = args.timeout_ms ?? 15_000;
      if (args.target) {
        await locate(session, args.target).waitFor({ state: args.state ?? "visible", timeout: t });
        return { text: `${args.target} is ${args.state ?? "visible"}.` };
      }
      if (args.text) {
        await page.getByText(args.text).first().waitFor({ state: "visible", timeout: t });
        return { text: `Text "${args.text}" is visible.` };
      }
      if (args.url) {
        const fragment = args.url;
        await page.waitForURL((u) => u.toString().includes(fragment), { timeout: t });
        return { text: `URL is now ${page.url()}.` };
      }
      if (args.load_state) {
        await page.waitForLoadState(args.load_state, { timeout: t });
        return { text: `Reached ${args.load_state}.` };
      }
      if (args.ms) {
        await page.waitForTimeout(args.ms);
        return { text: `Waited ${args.ms}ms.` };
      }
      throw new Error("Provide one of target, text, url, load_state or ms.");
    },
  }),

  info: define({
    description: "Get the current URL, title and open tabs.",
    readOnly: true,
    schema: {},
    async handler(session) {
      const tabs = await session.listTabs();
      const state = await pageState(session);
      const lines = [`URL: ${state.url}`, `Title: ${state.title || "(untitled)"}`];
      if (tabs.length > 1) lines.push(`Tabs: ${tabs.map((t) => `${t.active ? "*" : ""}${t.id} ${t.url}`).join("  ")}`);
      return { text: lines.join("\n"), data: { ...state, tabs } };
    },
  }),

  evaluate: define({
    description: "Run a JavaScript expression in the page and return its JSON-serializable result.",
    schema: {
      expression: z.string().describe('e.g. "document.querySelectorAll(\'li\').length" or "(() => {...})()"'),
    },
    async handler(session, args) {
      const value = await session.page.evaluate(
        (expr) => Promise.resolve((0, eval)(expr)).then((v) => (v === undefined ? null : v)),
        args.expression,
      );
      const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
      return { text: text ?? "null", data: { value } };
    },
  }),
  tabs: define({
    description: "List open tabs. The active tab is the one other actions run against.",
    readOnly: true,
    schema: {},
    async handler(session) {
      const tabs = await session.listTabs();
      return {
        text: tabs.map((t) => `${t.active ? "*" : " "} ${t.id}  ${t.title || "(untitled)"} — ${t.url}`).join("\n"),
        data: { tabs },
      };
    },
  }),

  tab_new: define({
    description: "Open a new tab (optionally at a URL) and make it active.",
    schema: { url: z.string().optional() },
    async handler(session, args) {
      const tab = await session.newTab(args.url ? normalizeUrl(args.url) : undefined);
      return { text: `Opened tab ${tab.id}${args.url ? ` at ${tab.url}` : ""}.`, data: { tab } };
    },
  }),

  tab_switch: define({
    description: 'Make another tab active, by id ("t2") or index (0-based).',
    schema: { tab: z.union([z.string(), z.number().int()]) },
    async handler(session, args) {
      const tab = await session.switchTab(args.tab);
      return { text: `Switched to ${tab.id}: ${tab.title || "(untitled)"} — ${tab.url}`, data: { tab } };
    },
  }),

  tab_close: define({
    description: "Close a tab (default: the active tab).",
    schema: { tab: z.union([z.string(), z.number().int()]).optional() },
    async handler(session, args) {
      const closed = await session.closeTab(args.tab);
      const active = (await session.listTabs()).find((t) => t.active);
      return { text: `Closed ${closed}. Active tab: ${active?.id} — ${active?.url}` };
    },
  }),

  upload: define({
    description:
      "Attach files to a file input. Target the <input type=file> or the button that opens the file picker. Files are local paths (local mode) or names uploaded via POST /api/sessions/:id/files.",
    schema: { target, files: z.array(z.string()).min(1) },
    async handler(session, args) {
      const files = args.files.map((f) => session.resolveUploadPath(f));
      const locator = locate(session, args.target);
      await ensureExists(session, args.target, locator);
      const isFileInput = await locator.evaluate(
        (el) => el instanceof HTMLInputElement && el.type === "file",
      );
      if (isFileInput) await locator.setInputFiles(files);
      else {
        const [chooser] = await Promise.all([session.page.waitForEvent("filechooser", { timeout: 5000 }), locator.click()]);
        await chooser.setFiles(files);
      }
      return { text: `Attached ${files.length} file(s) to ${args.target}.` };
    },
  }),

  downloads: define({
    description: "List files downloaded in this session, with where they were saved.",
    readOnly: true,
    schema: {},
    async handler(session) {
      const list = session.downloads;
      if (!list.length) return { text: "No downloads yet. Click a download link and they are saved automatically.", data: { downloads: [] } };
      return {
        text: list
          .map((d) => `${d.state === "done" ? "✓" : d.state === "failed" ? "✗" : "…"} ${d.name} (${formatBytes(d.size)}) → ${d.path}${d.error ? ` — ${d.error}` : ""}`)
          .join("\n"),
        data: { downloads: list },
      };
    },
  }),

  network: define({
    description:
      "Control network traffic: block URL patterns (\"*doubleclick.net*\", \"*.png\") or resource types (image, media, font, stylesheet, script, xhr, fetch), add request headers, or go offline. Settings merge with the current ones; pass clear=true to reset first.",
    schema: {
      block: z.array(z.string()).optional().describe("URL patterns to block. * is a wildcard; plain strings match anywhere in the URL."),
      block_types: z.array(z.string()).optional().describe("Resource types to block"),
      headers: z.record(z.string(), z.string()).optional().describe("Extra headers sent with every request"),
      offline: z.boolean().optional(),
      block_ads: z.boolean().optional().describe("Block requests to known ad and tracking hosts"),
      allowed_domains: z
        .array(z.string())
        .optional()
        .describe("Only allow top-level navigation to these domains and their subdomains. Empty list removes the restriction."),
      clear: z.boolean().optional().describe("Reset all rules before applying these"),
    },
    async handler(session, args) {
      const rules = await session.setNetwork({
        block: args.block,
        blockTypes: args.block_types,
        headers: args.headers,
        offline: args.offline,
        blockAds: args.block_ads,
        allowedDomains: args.allowed_domains,
        clear: args.clear,
      });
      const parts = [
        `Blocked patterns: ${rules.block.length ? rules.block.join(", ") : "none"}`,
        `Blocked types: ${rules.blockTypes.length ? rules.blockTypes.join(", ") : "none"}`,
        `Extra headers: ${Object.keys(rules.headers).length ? Object.keys(rules.headers).join(", ") : "none"}`,
        `Offline: ${rules.offline ? "yes" : "no"}`,
        `Ad blocking: ${rules.blockAds ? "on" : "off"}`,
        `Allowed domains: ${rules.allowedDomains.length ? rules.allowedDomains.join(", ") : "any"}`,
      ];
      return { text: parts.join("\n"), data: { rules } };
    },
  }),

  network_log: define({
    description: "Show recent network requests with status codes and timings. Useful to find API calls and failures.",
    readOnly: true,
    schema: {
      filter: z.string().optional().describe("Only requests whose URL contains this"),
      type: z.string().optional().describe("Only this resource type, e.g. fetch, xhr, document"),
      failed_only: z.boolean().optional(),
      limit: z.number().int().positive().max(500).optional().describe("Default 50"),
    },
    async handler(session, args) {
      let entries = session.networkLog;
      if (args.filter) entries = entries.filter((e) => e.url.includes(args.filter!));
      if (args.type) entries = entries.filter((e) => e.type === args.type);
      if (args.failed_only) entries = entries.filter((e) => e.state === "failed" || (e.status ?? 0) >= 400);
      entries = entries.slice(-(args.limit ?? 50));
      if (!entries.length) return { text: "No matching requests.", data: { entries } };
      return {
        text: entries
          .map((e) => `${e.method} ${e.status ?? (e.state === "failed" ? "ERR" : "…")} ${e.type} ${e.ms != null ? e.ms + "ms" : ""} ${e.url.slice(0, 160)}${e.error ? ` (${e.error})` : ""}`)
          .join("\n"),
        data: { entries },
      };
    },
  }),

  markdown: define({
    description: "Return the main content of the current page as Markdown: headings, paragraphs, lists, links, tables and code.",
    readOnly: true,
    schema: { max_chars: z.number().int().positive().optional().describe("Truncate output (default 30000)") },
    async handler(session, args) {
      const md = await session.page.evaluate(MARKDOWN_SCRIPT, args.max_chars ?? 30_000);
      return { text: md || "(no content)" };
    },
  }),

  console_logs: define({
    description: "Show recent browser console messages and uncaught page errors.",
    readOnly: true,
    schema: {
      level: z.enum(["all", "error", "warning", "log", "info", "debug"]).optional().describe("Default all"),
      limit: z.number().int().positive().max(1000).optional().describe("Default 50"),
    },
    async handler(session, args) {
      let entries = session.consoleLog;
      const level = args.level ?? "all";
      if (level === "error") entries = entries.filter((e) => e.type === "error" || e.type === "pageerror");
      else if (level !== "all") entries = entries.filter((e) => e.type === level);
      entries = entries.slice(-(args.limit ?? 50));
      if (!entries.length) return { text: "No console messages.", data: { entries } };
      return {
        text: entries.map((e) => `${e.ts.slice(11, 19)} [${e.type}] ${e.text}`).join("\n"),
        data: { entries },
      };
    },
  }),

  solve_captcha: define({
    description:
      "Detect and solve a CAPTCHA on the current page (reCAPTCHA v2, hCaptcha, Cloudflare Turnstile, or an image CAPTCHA set up on the session). Needs a solver configured on the server.",
    schema: { timeout_ms: z.number().int().positive().max(300_000).optional() },
    async handler(session, args) {
      const result = await session.solveCaptchaNow(args.timeout_ms);
      if (!result) return { text: "No CAPTCHA found on this page." };
      return { text: `Solved ${result.kind} in ${Math.round(result.ms / 100) / 10}s.`, data: result };
    },
  }),

  recording_start: define({
    description: "Start recording this session (screen and actions). Watch it later in the browserdock UI.",
    schema: {},
    async handler(session) {
      const meta = await session.startRecording();
      return { text: `Recording ${meta.id} started.`, data: { recording: meta } };
    },
  }),

  recording_stop: define({
    description: "Stop recording this session and save it.",
    schema: {},
    async handler(session) {
      const meta = await session.stopRecording();
      return {
        text: `Recording ${meta.id} saved: ${Math.round(meta.durationMs / 1000)}s, ${meta.frames} frames, ${meta.actions} actions.`,
        data: { recording: meta },
      };
    },
  }),
} as const;

export type ActionName = string;
export type AnyActionDef = ActionDef<Shape> & { source: string };

const registry = new Map<string, AnyActionDef>();
for (const [name, def] of Object.entries(ACTIONS)) registry.set(name, { ...(def as ActionDef<Shape>), source: "core" });

export function registerAction(name: string, def: ActionDef<Shape>, source: string) {
  if (!/^[a-z][a-z0-9_]{0,47}$/.test(name)) throw new Error(`Invalid action name "${name}" (use lowercase letters, digits and _)`);
  if (registry.has(name)) throw new Error(`Action "${name}" is already defined by ${registry.get(name)!.source}`);
  registry.set(name, { ...def, source });
}

export function listActions() {
  return [...registry.entries()];
}

export function isAction(name: string) {
  return registry.has(name);
}

export async function runAction(session: Session, name: string, rawArgs: Record<string, unknown>) {
  const def = registry.get(name);
  if (!def) throw new Error(`Unknown action "${name}"`);
  const parsed = z.object(def.schema).strict().safeParse(rawArgs ?? {});
  if (!parsed.success) {
    throw new Error(`Invalid arguments for ${name}: ${z.prettifyError(parsed.error)}`);
  }
  return def.handler(session, parsed.data);
}

export function formatBytes(n: number | null | undefined) {
  if (n == null) return "?";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
