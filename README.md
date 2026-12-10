<p align="center">
  <a href="https://browserdock.io"><img src="brand/social/share-card.png" alt="browserdock: self-hosted browsers for AI agents" width="960"></a>
</p>

<p align="center">
  <a href="https://browserdock.io">Website</a> ·
  <a href="docs/getting-started.md">Docs</a> ·
  <a href="docs/browserbase.md">Browserbase compatibility</a> ·
  <a href="https://github.com/browserdock/browserdock/issues">Issues</a> ·
  <a href="https://buymeacoffee.com/jessin">Buy me a coffee</a>
</p>

<p align="center">
  <a href="https://github.com/browserdock/browserdock/actions/workflows/ci.yml"><img src="https://github.com/browserdock/browserdock/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-FFB020.svg" alt="MIT license"></a>
</p>

Open-source browser infrastructure for AI agents. Run real Chromium sessions on your laptop or your own servers, drive them over MCP, the CLI, Playwright, Puppeteer or Selenium, and watch every one live.

browserdock speaks the Browserbase API. Point the Browserbase SDK, Stagehand, or any `connectOverCDP` code at it and it runs unchanged: no account, no per-minute bill, and your cookies and data stay on hardware you control.

```mermaid
flowchart LR
  A[Agents<br/>Claude, Cursor, Capy…] -- MCP --> D[browserdock]
  S[Browserbase SDK<br/>Stagehand] -- /v1 API --> D
  P[Playwright · Puppeteer<br/>Selenium] -- CDP / WebDriver --> D
  C[CLI · REST] --> D
  D --> L[Chromium<br/>on this machine]
  D --> K[Chromium<br/>in Docker containers]
  D -- WebSocket --> U[App: live view, inspector,<br/>recordings, team access]
```

## Quick start

```bash
curl -fsSL https://browserdock.io/install.sh | sh
browserdock --open
```

This downloads the official installer from browserdock.io, which builds the CLI from this public GitHub repository. It needs Node.js 20+. Windows users can download [install.ps1](https://browserdock.io/install.ps1). To inspect the installer first, download [install.sh](https://browserdock.io/install.sh) or [install.ps1](https://browserdock.io/install.ps1) before running it.

`browserdock --open` starts the server at `http://127.0.0.1:9700` and opens the app. browserdock uses Playwright's Chromium if installed (`browserdock install`), otherwise Chrome, Chromium, Edge or Brave.

**Give your agent a browser:**

```bash
claude mcp add browserdock -- browserdock mcp
```

**Or move Browserbase code over:**

```bash
export BROWSERBASE_BASE_URL=http://127.0.0.1:9700
export BROWSERBASE_API_KEY=local BROWSERBASE_PROJECT_ID=default
```

```js
import Browserbase from "@browserbasehq/sdk";
import { chromium } from "playwright-core";

const bb = new Browserbase();                       // reads BROWSERBASE_BASE_URL
const session = await bb.sessions.create({ projectId: "default", browserSettings: { blockAds: true } });
const browser = await chromium.connectOverCDP(session.connectUrl);
await browser.contexts()[0].pages()[0].goto("https://example.com");
```

## What you get

| | |
| --- | --- |
| **Agent access** | MCP over stdio and HTTP with 30+ browser tools, plus `web_search` and `web_fetch` |
| **Browserbase-compatible API** | Sessions, contexts, extensions, uploads, downloads, logs, recordings, debug URLs, fetch and search. Tested against the Node and Python SDKs and Stagehand 4 |
| **Bring your own client** | Playwright and Puppeteer over CDP, Selenium over WebDriver, with per-session signing keys |
| **Live view** | Watch every session, take control to sign in or solve something by hand, embed the view in your own app |
| **Inspector** | Agent actions, network requests and rules, console, downloads, session details |
| **Sessions** | Persistent profiles, proxies with auth, user agent, locale, timezone, geolocation, viewport, extensions, timeouts, keepAlive |
| **Stealth** | No automation flags, clean UA and client hints, `navigator.webdriver` false, realistic `window.chrome`, plugins and WebGL |
| **CAPTCHAs** | reCAPTCHA, hCaptcha, Turnstile and image CAPTCHAs through CapSolver or 2Captcha |
| **Guardrails** | Ad and tracker blocking, allowed-domain lists, policy hooks |
| **Recordings** | Replay with an action timeline; export MP4 |
| **Isolation** | Each session in its own Docker container, optionally under gVisor or Kata |
| **Limits** | Max concurrent sessions with a queue, idle and hard timeouts, per-session memory limits |
| **Teams** | Tokens with viewer/operator/admin roles, share links, presence and a control lock |
| **Self-hosting** | `--remote` mode, Docker image, Helm chart |
| **Plugins** | Add tools and policy hooks in a few lines of JavaScript |

## Documentation

- [Getting started](docs/getting-started.md)
- [Connect an agent (MCP)](docs/mcp.md)
- [Browserbase compatibility](docs/browserbase.md)
- [Sessions](docs/sessions.md)
- [Stealth and CAPTCHAs](docs/stealth-and-captchas.md)
- [Fetch and search](docs/fetch-and-search.md)
- [Isolation](docs/isolation.md)
- [Self-hosting](docs/self-hosting.md)
- [CLI](docs/cli.md) · [REST API](docs/api.md) · [Plugins](docs/plugins.md) · [Configuration](docs/configuration.md)

## browserdock and Browserbase

Browserbase is a hosted service: managed residential proxies in many countries, a global fleet, compliance certifications, and nothing to run. browserdock is software you run: the same API shape and client compatibility, with sessions on your own machines. Pick browserdock when you want local development without a cloud dependency, data that never leaves your network, predictable cost at volume, or to inspect and change the code. Bring your own proxy provider and CAPTCHA solver key.

## Development

```bash
npm install
npm run build
node dist/cli.js install         # Playwright's Chromium (extensions, Stagehand)
npm test
```

`npm test` runs five suites against real browsers:

- `test/e2e.mjs`: MCP over stdio and HTTP, tools, tabs, files, network, recording, plugins
- `test/team.mjs`: auth, roles, share links, remote clients, CDP signing keys
- `test/features.mjs`: stealth, proxy auth, locale/timezone/geolocation, ad blocking, allowed domains, CAPTCHA solving (mock provider), queue, timeouts, memory watchdog, console, MP4, fetch, search
- `test/compat.mjs`: Browserbase SDK, Playwright, Puppeteer, Selenium and Stagehand
- `test/container.mjs`: Docker isolation (skipped when Docker isn't running)

## Support

browserdock is free and MIT licensed. If it saves you a cloud bill, you can [buy me a coffee](https://buymeacoffee.com/jessin).

## License

MIT
