# Fetch and search

Quick web access without opening a session. Available as MCP tools (`web_fetch`, `web_search`), CLI commands, and Browserbase's `/v1/fetch` and `/v1/search`.

## Fetch

```bash
browserdock fetch https://example.com              # Markdown of the main content
browserdock fetch https://api.example.com/x --format json
browserdock fetch https://example.com --format raw
```

- `markdown` renders the page in a shared headless browser (with stealth), waits for it to load, and converts the main content to Markdown.
- `raw` and `json` make a plain HTTP request and return the body.

`POST /v1/fetch` takes Browserbase's `{ url, allowRedirects, allowInsecureSsl, proxies }` plus `format`, and returns `{ id, statusCode, headers, content, contentType, encoding }`.

## Search

```bash
browserdock search "playwright connectOverCDP" -n 5
```

| Provider | Setup |
| --- | --- |
| `duckduckgo` (default) | none; scrapes DuckDuckGo's HTML results |
| `brave` | `BROWSERDOCK_SEARCH_PROVIDER=brave`, `BROWSERDOCK_SEARCH_API_KEY` |
| `exa` | `BROWSERDOCK_SEARCH_PROVIDER=exa`, `BROWSERDOCK_SEARCH_API_KEY` |
| `searxng` | `BROWSERDOCK_SEARXNG_URL=https://searx.example` |

DuckDuckGo may rate-limit heavy use; use an API provider or your own SearXNG for production.
