# Sessions

A session is one browser with its own profile, tabs, network rules and logs. Start one from the app, the CLI (`browserdock start`), MCP (`browser_session_start`), the native API (`POST /api/sessions`) or the Browserbase API (`POST /v1/sessions`).

## Profiles (Browserbase "contexts")

- **Ephemeral** (default): a fresh profile, deleted when the session stops.
- **Persistent**: name a profile and its cookies, storage and logins are kept in `~/.browserdock/profiles/<name>`.
  ```bash
  browserdock start --profile work
  browserdock start --profile work --no-persist   # use the logins, discard changes
  ```
- A Browserbase context is a profile with a generated id. `browserSettings.context.persist: false` runs on a copy.

One profile can be used by one session at a time.

## Settings

| Setting | CLI flag | Native / MCP field | Browserbase field |
| --- | --- | --- | --- |
| Proxy | `--proxy http://user:pass@host:8080` | `proxy` | `proxies` |
| User agent | `--user-agent` | `userAgent` / `user_agent` | `browserSettings.userAgent` |
| Locale | `--locale de-DE` | `locale` | `browserSettings.locale` |
| Timezone | `--timezone Europe/Berlin` | `timezone` | `browserSettings.timezone` |
| Geolocation | `--geo 52.52,13.40` | `geolocation` | `browserSettings.geolocation` |
| Viewport | `--viewport 1440x900` | `viewport` | `browserSettings.viewport` |
| Extensions | `--extension <id>` | `extensions` | `extensionId` |
| Ad blocking | `--block-ads` | `blockAds` / `block_ads` | `browserSettings.blockAds` |
| Allowed domains | `--allow-domain example.com` | `allowedDomains` | `browserSettings.allowedDomains` |
| CAPTCHA solving | `--solve-captchas` | `solveCaptchas` | `browserSettings.solveCaptchas` (default on) |
| Stealth | `--no-stealth` to turn off | `stealth` | always on |
| Lifetime | `--timeout <s>` | `timeout` / `timeout_seconds` | `timeout` (default 300) |
| Recording | `--record` | `record` | `browserSettings.recordSession` (default on) |
| Headless | `--headless` | `headless` | `browserSettings.headless` (default on) |
| Isolation | `--isolation container` | `isolation` | `browserSettings.isolation` |

Proxies accept `http://`, `https://` and `socks5://` URLs, with credentials for HTTP proxies. `--proxy` on `serve` (or `BROWSERDOCK_PROXY`) sets a default for every session; Browserbase's `proxies: true` and managed proxies use that default.

Locale also sets `Accept-Language` and `navigator.languages`. Geolocation grants the permission automatically.

## Lifetime

- **timeout**: the session stops after this many seconds; its status becomes `TIMED_OUT`.
- **keepAlive** (Browserbase sessions): with `keepAlive: false`, the default, the session stops a few seconds after the last CDP client disconnects. Native sessions always stay alive until stopped.
- **Idle timeout** (`serve --idle-timeout <s>`, default 30 min with `--remote`, off locally): sessions nobody is watching, driving or connected to are stopped.
- **Memory limit** (`--max-session-memory <mb>`): sessions whose browser process tree uses more memory are stopped with status `ERROR`. Container sessions get a hard Docker memory limit instead.

## Concurrency

`serve --max-sessions <n>` (default 10, or `BROWSERDOCK_MAX_SESSIONS`) caps running browsers. Extra requests wait in a queue for up to 60 seconds, then fail with HTTP 429. The app shows `running/limit` in the sidebar and Settings shows the queue.

## Recordings

Recordings capture screen frames, agent actions and page loads into `~/.browserdock/recordings`. Replay them in the app, or export MP4 with `browserdock export <id>` or the **MP4** button (needs ffmpeg on the server, or `BROWSERDOCK_FFMPEG`).

## Files

- Downloads land in `~/.browserdock/downloads/<session>/`. Get them in the app, with `browserdock downloads`, from `GET /api/sessions/:id/downloads/:name`, or as a zip from `GET /v1/sessions/:id/downloads`.
- Uploads: `browser_upload` sets files on an input or file chooser. Remote clients first send the file (`POST /api/sessions/:id/files` or `POST /v1/sessions/:id/uploads`).

## Extensions

Upload a zipped unpacked extension (with `manifest.json`) from Settings, with `browserdock extension upload ext.zip`, or with `POST /v1/extensions`, then start a session with it. Extensions need Playwright's Chromium (`npx browserdock install`); in containers they always work.
