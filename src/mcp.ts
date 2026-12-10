import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { listActions, type ActionResult } from "./actions.js";
import type { Backend } from "./backend.js";
import type { SessionInfo } from "./session.js";
import { cleanError } from "./session.js";
import { VERSION } from "./paths.js";
export const DEFAULT_SESSION = "default";

const sessionId = z
  .string()
  .optional()
  .describe(`Session to use. Omit to use the "${DEFAULT_SESSION}" session, which starts automatically.`);

function ok(text: string): CallToolResult {
  return { content: [{ type: "text", text }] };
}

function fail(err: unknown): CallToolResult {
  return { content: [{ type: "text", text: `Error: ${cleanError(err)}` }], isError: true };
}

function describeSession(s: SessionInfo, viewerUrl: string) {
  return [
    `Session "${s.id}" (${s.profile ? `profile "${s.profile}"` : "ephemeral"}, ${s.headless ? "headless" : "headed"}, ${s.isolation} isolation${s.recording ? ", recording" : ""})`,
    `URL: ${s.url}`,
    `Live view: ${viewerUrl}#/live/${encodeURIComponent(s.id)}`,
  ].join("\n");
}

function toResult(result: ActionResult): CallToolResult {
  const content: CallToolResult["content"] = [{ type: "text", text: result.text }];
  if (result.image) content.push({ type: "image", data: result.image.data, mimeType: result.image.mimeType });
  return { content };
}

export function createMcpServer(backend: Backend) {
  const server = new McpServer(
    { name: "browserdock", version: VERSION },
    {
      instructions: [
        "browserdock gives you a real, isolated Chromium browser.",
        `Every tool takes an optional session_id; omit it to use the "${DEFAULT_SESSION}" session, which starts on first use.`,
        "Typical loop: browser_navigate → browser_snapshot (get element refs like e12) → browser_click / browser_type with target=\"e12\" → browser_snapshot again.",
        "Use browser_extract for page text and browser_screenshot when layout matters.",
        `The user can watch live at ${backend.viewerUrl}.`,
        "Use browser_session_start with a profile name to keep logins between runs.",
      ].join("\n"),
    },
  );

  server.registerTool(
    "browser_session_start",
    {
      title: "Start browser session",
      description:
        "Start a new isolated browser session. Without a profile the session is ephemeral (all data deleted on stop). With a profile, cookies and logins persist in that named profile.",
      inputSchema: {
        session_id: z.string().optional().describe("Name for the session (default: random)"),
        profile: z.string().optional().describe("Persistent profile name, e.g. \"work\". Omit for an ephemeral session."),
        headless: z.boolean().optional().describe("Run without a visible window (the live viewer still works)"),
        isolation: z
          .enum(["local", "container"])
          .optional()
          .describe("local: Chromium on this machine. container: Chromium inside a Docker container (needs Docker)."),
        record: z.boolean().optional().describe("Record the session so it can be replayed later"),
        proxy: z.string().optional().describe('Proxy URL, e.g. "http://user:pass@host:8080" or "socks5://host:1080"'),
        user_agent: z.string().optional(),
        locale: z.string().optional().describe('e.g. "de-DE"'),
        timezone: z.string().optional().describe('IANA zone, e.g. "Europe/Berlin"'),
        geolocation: z.object({ latitude: z.number(), longitude: z.number(), accuracy: z.number().optional() }).optional(),
        viewport: z.object({ width: z.number().int(), height: z.number().int() }).optional(),
        stealth: z.boolean().optional().describe("Reduce bot-detection signals (default true)"),
        block_ads: z.boolean().optional(),
        allowed_domains: z.array(z.string()).optional().describe("Only allow navigation to these domains"),
        solve_captchas: z.boolean().optional().describe("Solve CAPTCHAs automatically (needs a solver configured on the server)"),
        extensions: z.array(z.string()).optional().describe("IDs of uploaded Chrome extensions to load"),
        timeout_seconds: z.number().int().positive().optional().describe("Close the session automatically after this long"),
      },
    },
    async (args) => {
      try {
        const info = await backend.createSession({
          id: args.session_id,
          profile: args.profile,
          headless: args.headless,
          isolation: args.isolation,
          record: args.record,
          proxy: args.proxy,
          userAgent: args.user_agent,
          locale: args.locale,
          timezone: args.timezone,
          geolocation: args.geolocation,
          viewport: args.viewport,
          stealth: args.stealth,
          blockAds: args.block_ads,
          allowedDomains: args.allowed_domains,
          solveCaptchas: args.solve_captchas,
          extensions: args.extensions,
          timeout: args.timeout_seconds,
        });
        return ok(describeSession(info, backend.viewerUrl));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "browser_session_list",
    {
      title: "List browser sessions",
      description: "List running browser sessions and saved persistent profiles.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const [sessions, profiles] = await Promise.all([backend.listSessions(), backend.listProfiles()]);
        const lines = sessions.length
          ? sessions.map(
              (s) =>
                `- ${s.id}: ${s.title || "(untitled)"} — ${s.url} [${s.profile ? `profile ${s.profile}` : "ephemeral"}, ${s.isolation}, ${s.tabs.length} tab(s)${s.recording ? ", recording" : ""}]`,
            )
          : ["(no running sessions)"];
        lines.push("", `Saved profiles: ${profiles.length ? profiles.map((p) => p.name).join(", ") : "(none)"}`, `Live view: ${backend.viewerUrl}`);
        return ok(lines.join("\n"));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "browser_session_stop",
    {
      title: "Stop browser session",
      description: "Close a browser session. Ephemeral sessions are deleted; persistent profiles keep their data.",
      inputSchema: { session_id: sessionId },
      annotations: { destructiveHint: true },
    },
    async (args) => {
      try {
        const id = args.session_id ?? DEFAULT_SESSION;
        await backend.closeSession(id);
        return ok(`Session "${id}" stopped.`);
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "web_search",
    {
      title: "Search the web",
      description: "Search the web and get titles, URLs and snippets. Fast; no browser session needed.",
      inputSchema: {
        query: z.string(),
        num_results: z.number().int().min(1).max(25).optional(),
        include_domains: z.array(z.string()).optional(),
        exclude_domains: z.array(z.string()).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const r = await backend.search({
          query: args.query,
          numResults: args.num_results,
          includeDomains: args.include_domains,
          excludeDomains: args.exclude_domains,
        });
        if (!r.results.length) return ok("No results.");
        return ok(r.results.map((x, i) => `${i + 1}. ${x.title}\n   ${x.url}${x.excerpts?.length ? `\n   ${x.excerpts[0]}` : ""}`).join("\n"));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "web_fetch",
    {
      title: "Fetch a URL",
      description: "Fetch a URL without opening a session. format=markdown renders the page in a headless browser and returns its main content as Markdown; raw returns the response body; json parses a JSON response.",
      inputSchema: {
        url: z.string(),
        format: z.enum(["markdown", "raw", "json"]).optional().describe("Default markdown"),
        max_chars: z.number().int().positive().optional().describe("Default 30000"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const r = await backend.fetch({ url: args.url, format: args.format ?? "markdown", maxChars: args.max_chars ?? 30_000 });
        let text = typeof r.content === "string" ? r.content : JSON.stringify(r.content, null, 2);
        const max = args.max_chars ?? 30_000;
        if (text.length > max) text = text.slice(0, max) + "\n…[truncated]";
        return ok(`HTTP ${r.statusCode} · ${r.contentType}\n\n${text}`);
      } catch (err) {
        return fail(err);
      }
    },
  );

  for (const [name, def] of listActions()) {
    server.registerTool(
      `browser_${name}`,
      {
        description: def.description,
        inputSchema: { ...def.schema, session_id: sessionId },
        annotations: def.readOnly ? { readOnlyHint: true } : undefined,
      },
      async (input: Record<string, unknown>) => {
        const { session_id, ...args } = input;
        const id = (session_id as string | undefined) ?? DEFAULT_SESSION;
        try {
          if (id === DEFAULT_SESSION) await backend.ensureSession(id);
          return toResult(await backend.run(id, name, args));
        } catch (err) {
          return fail(err);
        }
      },
    );
  }

  return server;
}
