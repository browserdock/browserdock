# Browserbase compatibility

browserdock serves the Browserbase REST API (`/v1`) and its connection endpoints, so code written for Browserbase runs against browserdock by changing the base URL. Each integration below is covered by `test/compat.mjs`, which runs the real client libraries against a real server.

| Client | Tested with | How to point it at browserdock |
| --- | --- | --- |
| Browserbase Node SDK | `@browserbasehq/sdk` 2.30 | `new Browserbase({ apiKey, baseURL: "http://127.0.0.1:9700" })` or `BROWSERBASE_BASE_URL` |
| Browserbase Python SDK | `browserbase` (PyPI) | `Browserbase(api_key=..., base_url="http://127.0.0.1:9700")` or `BROWSERBASE_BASE_URL` |
| Stagehand | `@browserbasehq/stagehand` 4.5 | `browserbase.launch({ apiKey, baseUrl: "http://127.0.0.1:9700" })` |
| Playwright | `connectOverCDP(session.connectUrl)` | nothing to change |
| Puppeteer | `puppeteer.connect({ browserWSEndpoint: session.connectUrl })` | nothing to change |
| Selenium | `session.seleniumRemoteUrl` | see below |

## API keys and project

- **Local mode** (default): no key is checked. Pass any string, e.g. `"local"`.
- **With `--auth` / `--remote`**: the API key is a browserdock token, sent as `X-BB-API-Key` (what the SDKs send) or `Authorization: Bearer`. Viewer tokens can read but not create or release sessions.
- There is one project, `default`. `BROWSERBASE_PROJECT_ID=default`; any project id is accepted on create.

## Node

```js
import Browserbase from "@browserbasehq/sdk";
import { chromium } from "playwright-core";

const bb = new Browserbase({ apiKey: process.env.BROWSERBASE_API_KEY, baseURL: "http://127.0.0.1:9700" });

const session = await bb.sessions.create({
  projectId: "default",
  browserSettings: {
    viewport: { width: 1440, height: 900 },
    blockAds: true,
    context: { id: contextId, persist: true },
  },
  proxies: [{ type: "external", server: "http://proxy.example:8080", username: "u", password: "p" }],
  userMetadata: { job: "nightly-scrape" },
  keepAlive: false,
  timeout: 600,
});

const browser = await chromium.connectOverCDP(session.connectUrl);
const page = browser.contexts()[0].pages()[0];
await page.goto("https://example.com");
await browser.close();               // keepAlive: false → the session ends when you disconnect
```

## Python

```python
from browserbase import Browserbase
from playwright.sync_api import sync_playwright

bb = Browserbase(api_key="local", base_url="http://127.0.0.1:9700")
session = bb.sessions.create(project_id="default")
with sync_playwright() as p:
    browser = p.chromium.connect_over_cdp(session.connect_url)
    page = browser.contexts[0].pages[0]
    page.goto("https://example.com")
```

## Stagehand

```js
import { browserbase, Stagehand } from "@browserbasehq/stagehand";

const browser = await browserbase.launch({ apiKey: "local", baseUrl: "http://127.0.0.1:9700", projectId: "default" });
const stagehand = await Stagehand.create({ browser, model: { modelName: "openai/gpt-5.4-mini", apiKey: process.env.OPENAI_API_KEY } });
const [page] = await browser.context.pages();
await page.goto("https://example.com");
await stagehand.act("click the first link");
```

Stagehand uploads its own Chrome extension when it creates a session, so the server needs Playwright's Chromium (`npx browserdock install`). Branded Google Chrome refuses unpacked extensions.

## Selenium

The session's `seleniumRemoteUrl` is a WebDriver endpoint. browserdock starts a ChromeDriver that matches the browser (downloaded once from Chrome for Testing into `~/.browserdock/drivers`, or `BROWSERDOCK_CHROMEDRIVER`) and attaches it to the running session.

```js
import { Builder } from "selenium-webdriver";

const driver = await new Builder()
  .forBrowser("chrome")
  .usingServer(`${session.seleniumRemoteUrl}/${session.signingKey}`)
  .build();
await driver.get("https://example.com");
await driver.quit();   // detaches; release the session through the API
```

Browserbase's own form also works: use `seleniumRemoteUrl` as is and send the `x-bb-signing-key` header with an HTTP agent.

## Connect URLs and signing keys

`connectUrl` is `ws://<host>/cdp/<sessionId>?signingKey=<key>`. The signing key is per session and is the only credential the URL needs, so you can hand it to a process that has no API key. In local mode any client on the machine can connect; with auth on, a wrong or missing key is refused unless the request carries an operator token.

`/cdp/<id>/json/version` and `/json/list` are also served, so tools that discover the WebSocket URL over HTTP work.

Downloads made through a CDP client always land in the session's downloads folder, so `sessions.downloads.list` can return them. Requests from the client to redirect downloads (`Browser.setDownloadBehavior`) are acknowledged and ignored.

## Endpoint coverage

| Endpoint | Status |
| --- | --- |
| `POST /v1/sessions` | ✓ `browserSettings` (`viewport`, `context`, `extensionId`, `blockAds`, `solveCaptchas`, `captchaImageSelector`, `captchaInputSelector`, `recordSession`, `os`, `advancedStealth`*, `ignoreCertificateErrors`), plus browserdock additions `userAgent`, `locale`, `timezone`, `geolocation`, `allowedDomains`, `headless`, `isolation`; `proxies` (`true`, external, or managed via `BROWSERDOCK_PROXY`); `keepAlive`; `timeout` (60–21600 s, default 300); `userMetadata`; `extensionId` |
| `GET /v1/sessions` | ✓ `status` filter and `q` metadata queries (`user_metadata['key']:'value'`) |
| `GET /v1/sessions/:id` | ✓ includes `connectUrl` while running |
| `POST /v1/sessions/:id` | ✓ `status: "REQUEST_RELEASE"`, `userMetadata` |
| `GET /v1/sessions/:id/debug` | ✓ live view URLs (iframe-friendly) and per-page entries |
| `GET /v1/sessions/:id/logs` | ✓ CDP requests/responses from connected clients and console messages |
| `GET /v1/sessions/:id/recording` | ✓ recorded events (browserdock records screen frames and actions, not rrweb DOM events) |
| `GET /v1/sessions/:id/replays[/:pageId]` | ✓ replay list; a replay downloads as MP4 (needs ffmpeg) |
| `GET /v1/sessions/:id/downloads` | ✓ zip of downloaded files |
| `POST /v1/sessions/:id/uploads` | ✓ stores the file on the browser host and returns its path for `setInputFiles` |
| `PUT /v1/sessions/:id/labels` | ✓ stored with the session metadata |
| `POST/GET/PUT/DELETE /v1/contexts` | ✓ contexts are browserdock profiles; `persist: false` uses a throwaway copy |
| `POST/GET/DELETE /v1/extensions` | ✓ zip upload, loaded per session |
| `GET /v1/projects`, `/:id`, `/:id/usage` | ✓ single `default` project; usage is browser minutes |
| `POST /v1/fetch` | ✓ see [Fetch and search](fetch-and-search.md) |
| `POST /v1/search` | ✓ |
| Functions, agents, secrets, webhooks, certificates, navigation policies, top-level `/v1/downloads`, `/v1/labels` | ✗ not implemented (404) |

\* Stealth is always on unless turned off per session; there is no separate "advanced" tier.

Differences to know about:

- Sessions are not region-bound; `region` is omitted from responses.
- `proxyBytes` is always 0.
- Session history lives in memory and resets when the server restarts. Contexts, extensions, recordings and downloads are on disk.
