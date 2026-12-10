import http from "node:http";
import https from "node:https";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { chromium, type Browser } from "playwright-core";
import { resolveBrowser } from "./browser.js";
import { MARKDOWN_SCRIPT } from "./markdown.js";
import { STEALTH_ARGS, chromeMajorVersion, hostOS, stealthScript, stealthUserAgent } from "./stealth.js";

export type FetchParams = {
  url: string;
  format?: "raw" | "json" | "markdown";
  allowRedirects?: boolean;
  allowInsecureSsl?: boolean;
  proxies?: boolean;
  render?: boolean;
  maxChars?: number;
};

export type FetchResult = {
  id: string;
  content: string | Record<string, unknown>;
  contentType: string;
  encoding: string;
  headers: Record<string, string>;
  statusCode: number;
};

const UA = () => {
  try {
    const exe = resolveBrowser().executablePath;
    const major = exe ? chromeMajorVersion(exe) : null;
    return stealthUserAgent(major ?? 140, hostOS());
  } catch {
    return stealthUserAgent(140, hostOS());
  }
};

function request(url: string, opts: { insecure: boolean; redirects: boolean; proxy?: string }, hops = 0): Promise<{
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  url: string;
}> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const lib = target.protocol === "http:" ? http : https;
    const req = lib.request(
      target,
      {
        method: "GET",
        headers: {
          "user-agent": UA(),
          accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
          "accept-encoding": "gzip, deflate, br",
          "accept-language": "en-US,en;q=0.9",
        },
        rejectUnauthorized: !opts.insecure,
        timeout: 30_000,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (opts.redirects && status >= 300 && status < 400 && res.headers.location && hops < 10) {
          res.resume();
          return resolve(request(new URL(res.headers.location, target).toString(), opts, hops + 1));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > 25 * 1024 * 1024) req.destroy(new Error("Response larger than 25 MB"));
          else chunks.push(c);
        });
        res.on("end", () => {
          let body = Buffer.concat(chunks);
          const encoding = String(res.headers["content-encoding"] ?? "");
          try {
            if (encoding.includes("br")) body = zlib.brotliDecompressSync(body);
            else if (encoding.includes("gzip")) body = zlib.gunzipSync(body);
            else if (encoding.includes("deflate")) body = zlib.inflateSync(body);
          } catch {}
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(", ") : String(v);
          resolve({ status, headers, body, url: target.toString() });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("Request timed out")));
    req.on("error", reject);
    req.end();
  });
}

let renderer: Promise<Browser> | null = null;
function getRenderer() {
  renderer ??= (async () => {
    const target = resolveBrowser();
    return chromium.launch({
      executablePath: target.executablePath,
      headless: true,
      args: STEALTH_ARGS,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
    });
  })().catch((err) => {
    renderer = null;
    throw err;
  });
  return renderer;
}

export async function closeRenderer() {
  if (!renderer) return;
  const r = renderer;
  renderer = null;
  try {
    await (await r).close();
  } catch {}
}

export async function webFetch(params: FetchParams): Promise<FetchResult> {
  const url = /^[a-z][a-z0-9+.-]*:/i.test(params.url) ? params.url : `https://${params.url}`;
  if (!/^https?:/i.test(url)) throw new Error("Only http and https URLs can be fetched");
  const id = crypto.randomUUID();
  const format = params.format ?? "raw";
  const proxy = params.proxies ? process.env.BROWSERDOCK_PROXY : undefined;

  if (format === "markdown" || params.render) {
    const browser = await getRenderer();
    const context = await browser.newContext({
      ignoreHTTPSErrors: !!params.allowInsecureSsl,
      userAgent: UA(),
      proxy: proxy ? { server: proxy } : undefined,
    });
    try {
      await context.addInitScript(stealthScript({ os: hostOS(), languages: ["en-US", "en"] }));
      const page = await context.newPage();
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
      if (params.allowRedirects === false && response && response.request().redirectedFrom()) {
        const first = response.request().redirectedFrom()!;
        const r = await first.response();
        return {
          id,
          content: "",
          contentType: r?.headers()["content-type"] ?? "",
          encoding: "utf-8",
          headers: r?.headers() ?? {},
          statusCode: r?.status() ?? 0,
        };
      }
      const content =
        format === "markdown"
          ? await page.evaluate(MARKDOWN_SCRIPT, params.maxChars ?? 200_000)
          : await page.content();
      return {
        id,
        content,
        contentType: format === "markdown" ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8",
        encoding: "utf-8",
        headers: response?.headers() ?? {},
        statusCode: response?.status() ?? 0,
      };
    } finally {
      await context.close().catch(() => {});
    }
  }

  const res = await request(url, {
    insecure: !!params.allowInsecureSsl,
    redirects: params.allowRedirects !== false,
  });
  const contentType = res.headers["content-type"] ?? "";
  const textual = /^(text\/|application\/(json|xml|javascript|xhtml|ld\+json|rss|atom))|\+json|\+xml/i.test(contentType) || !contentType;
  if (format === "json") {
    try {
      return {
        id,
        content: JSON.parse(res.body.toString("utf8")),
        contentType,
        encoding: "utf-8",
        headers: res.headers,
        statusCode: res.status,
      };
    } catch {
      throw new Error(
        `The response from ${url} is not JSON (${contentType || "no content type"}). Use format "markdown" for web pages.`,
      );
    }
  }
  return {
    id,
    content: textual ? res.body.toString("utf8") : res.body.toString("base64"),
    contentType,
    encoding: textual ? "utf-8" : "base64",
    headers: res.headers,
    statusCode: res.status,
  };
}

export type SearchParams = {
  query: string;
  numResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
};

export type SearchResult = {
  query: string;
  requestId: string;
  provider: string;
  results: { id: string; title: string; url: string; excerpts?: string[]; publishedDate?: string }[];
};

function decodeEntities(s: string) {
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

export function searchProvider() {
  return (process.env.BROWSERDOCK_SEARCH_PROVIDER ?? (process.env.BROWSERDOCK_SEARXNG_URL ? "searxng" : "duckduckgo")).toLowerCase();
}

export async function webSearch(params: SearchParams): Promise<SearchResult> {
  const limit = Math.min(Math.max(params.numResults ?? 10, 1), 25);
  const ops = [
    ...(params.includeDomains ?? []).map((d) => `site:${d}`),
    ...(params.excludeDomains ?? []).map((d) => `-site:${d}`),
  ];
  const q = [params.query, ...(params.includeDomains?.length ? [`(${ops.filter((o) => o.startsWith("site")).join(" OR ")})`] : []), ...ops.filter((o) => o.startsWith("-"))].join(" ");
  const provider = searchProvider();
  const key = process.env.BROWSERDOCK_SEARCH_API_KEY;
  let results: SearchResult["results"] = [];

  if (provider === "brave") {
    if (!key) throw new Error("Set BROWSERDOCK_SEARCH_API_KEY to your Brave Search API key");
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${limit}`, {
      headers: { "x-subscription-token": key, accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Brave Search: HTTP ${res.status}`);
    const json = (await res.json()) as { web?: { results?: { title: string; url: string; description?: string; page_age?: string }[] } };
    results = (json.web?.results ?? []).map((r) => ({
      id: crypto.randomUUID(),
      title: decodeEntities(r.title),
      url: r.url,
      excerpts: r.description ? [decodeEntities(r.description)] : [],
      publishedDate: r.page_age,
    }));
  } else if (provider === "searxng") {
    const base = process.env.BROWSERDOCK_SEARXNG_URL;
    if (!base) throw new Error("Set BROWSERDOCK_SEARXNG_URL to your SearXNG instance");
    const res = await fetch(`${base.replace(/\/+$/, "")}/search?format=json&q=${encodeURIComponent(q)}`);
    if (!res.ok) throw new Error(`SearXNG: HTTP ${res.status}`);
    const json = (await res.json()) as { results?: { title: string; url: string; content?: string; publishedDate?: string }[] };
    results = (json.results ?? []).map((r) => ({
      id: crypto.randomUUID(),
      title: r.title,
      url: r.url,
      excerpts: r.content ? [r.content] : [],
      publishedDate: r.publishedDate ?? undefined,
    }));
  } else if (provider === "exa") {
    if (!key) throw new Error("Set BROWSERDOCK_SEARCH_API_KEY to your Exa API key");
    const res = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: { "x-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        query: params.query,
        numResults: limit,
        includeDomains: params.includeDomains,
        excludeDomains: params.excludeDomains,
        contents: { highlights: true },
      }),
    });
    if (!res.ok) throw new Error(`Exa: HTTP ${res.status}`);
    const json = (await res.json()) as { results?: { title: string; url: string; highlights?: string[]; publishedDate?: string; author?: string }[] };
    results = (json.results ?? []).map((r) => ({
      id: crypto.randomUUID(),
      title: r.title,
      url: r.url,
      excerpts: r.highlights ?? [],
      publishedDate: r.publishedDate,
    }));
  } else if (provider === "duckduckgo") {
    const res = await fetch("https://html.duckduckgo.com/html/", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA() },
      body: new URLSearchParams({ q, kl: "us-en" }).toString(),
    });
    if (!res.ok) throw new Error(`DuckDuckGo: HTTP ${res.status}`);
    const html = await res.text();
    const blocks = html.split(/<div class="result results_links/).slice(1);
    for (const block of blocks) {
      if (/result--ad/.test(block.slice(0, 200))) continue;
      const link = block.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
      if (!link) continue;
      let href = link[1].replace(/&amp;/g, "&");
      const uddg = href.match(/[?&]uddg=([^&]+)/);
      if (uddg) href = decodeURIComponent(uddg[1]);
      if (href.startsWith("//")) href = `https:${href}`;
      const snippet = block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
      results.push({
        id: crypto.randomUUID(),
        title: decodeEntities(link[2]),
        url: href,
        excerpts: snippet ? [decodeEntities(snippet[1])] : [],
      });
    }
    if (!results.length && /anomaly|captcha/i.test(html)) {
      throw new Error("DuckDuckGo is rate-limiting this IP. Configure BROWSERDOCK_SEARCH_PROVIDER=brave, exa or searxng.");
    }
  } else {
    throw new Error(`Unknown search provider "${provider}". Use duckduckgo, brave, exa or searxng.`);
  }

  if (params.excludeDomains?.length) {
    results = results.filter((r) => {
      try {
        const h = new URL(r.url).hostname;
        return !params.excludeDomains!.some((d) => h === d || h.endsWith(`.${d}`));
      } catch {
        return true;
      }
    });
  }
  return { query: params.query, requestId: crypto.randomUUID(), provider, results: results.slice(0, limit) };
}
