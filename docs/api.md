# REST API

Two APIs share one server: the native `/api` (everything the app and CLI do) and the Browserbase-style `/v1` (see [Browserbase compatibility](browserbase.md)). With auth on, send `Authorization: Bearer <token>` (or `X-BB-API-Key` on `/v1`).

## Native API

| Method | Path | |
| --- | --- | --- |
| `GET` | `/api/health`, `/api/info`, `/api/me` | Status; capabilities, limits and services; current user |
| `GET` / `POST` | `/api/sessions` | List or create. Body: `id`, `profile`, `persist`, `headless`, `isolation`, `record`, `proxy`, `userAgent`, `locale`, `timezone`, `geolocation`, `viewport`, `extensions`, `stealth`, `blockAds`, `allowedDomains`, `solveCaptchas`, `timeout`, `memoryLimitMB` |
| `PUT` / `GET` / `DELETE` | `/api/sessions/:id` | Get-or-create, info, stop |
| `POST` | `/api/sessions/:id/:action` | Run any tool without the `browser_` prefix: `navigate`, `click`, `markdown`, `console_logs`, `solve_captcha`, … |
| `GET` | `/api/sessions/:id/connect` | `connectUrl`, `seleniumRemoteUrl`, `signingKey` (operator) |
| `GET` | `/api/sessions/:id/logs`, `/network`, `/console`, `/downloads`, `/downloads/:name`, `/frame` | Activity, requests, console, files, latest frame |
| `POST` | `/api/sessions/:id/files?name=…` | Upload a file for `upload` to use (raw body) |
| `GET` / `DELETE` | `/api/recordings`, `/api/recordings/:id` | Recordings |
| `GET` | `/api/recordings/:id/frames/:n`, `/api/recordings/:id/video.mp4` | Frames; MP4 export |
| `GET` / `DELETE` | `/api/profiles`, `/api/profiles/:name` | Profiles |
| `GET` / `POST` / `DELETE` | `/api/tokens`, `/api/shares` | Access tokens (admin) and share links |
| `POST` | `/mcp` | MCP over Streamable HTTP |
| `WS` | `/ws` | Live view protocol used by the app |
| `WS` / `GET` | `/cdp/:id`, `/cdp/:id/json/version` | Chrome DevTools Protocol proxy |
| `*` | `/webdriver/:id/...` | WebDriver (Selenium) endpoint |

```bash
curl -X POST localhost:9700/api/sessions -H 'content-type: application/json' \
  -d '{"id":"de","locale":"de-DE","timezone":"Europe/Berlin","blockAds":true}'
curl -X POST localhost:9700/api/sessions/de/navigate -H 'content-type: application/json' -d '{"url":"example.com"}'
curl -X POST localhost:9700/api/sessions/de/markdown -H 'content-type: application/json' -d '{}'
```

Errors return `{ "error": "..." }` with 400/401/403/404, or 429 when every browser slot is busy.

## Browserbase API

`/v1/sessions`, `/v1/contexts`, `/v1/extensions`, `/v1/projects`, `/v1/fetch`, `/v1/search`. See the [coverage table](browserbase.md#endpoint-coverage).
