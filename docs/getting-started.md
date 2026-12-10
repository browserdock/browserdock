# Getting started

## Install

```bash
npx browserdock --open
```

This starts the server on `http://127.0.0.1:9700` and opens the app. Node 20 or newer is required.

browserdock drives Chromium through Playwright. It looks for a browser in this order:

1. `BROWSERDOCK_EXECUTABLE`, if set
2. Playwright's Chromium, if installed (`npx browserdock install`)
3. Google Chrome, Chromium, Edge or Brave installed on the machine

Run `npx browserdock install` once if you want extensions (branded Chrome no longer loads unpacked extensions) or Stagehand, which loads its own extension.

## Your first session

From the CLI:

```bash
npx browserdock open news.ycombinator.com   # starts the "default" session if needed
npx browserdock snapshot                    # interactive elements with refs like e12
npx browserdock click e12
npx browserdock text --max 2000
```

From code, with the Browserbase SDK (see [Browserbase compatibility](browserbase.md)):

```js
import Browserbase from "@browserbasehq/sdk";
import { chromium } from "playwright-core";

const bb = new Browserbase({ apiKey: "local", baseURL: "http://127.0.0.1:9700" });
const session = await bb.sessions.create({ projectId: "default" });
const browser = await chromium.connectOverCDP(session.connectUrl);
const page = browser.contexts()[0].pages()[0];
await page.goto("https://example.com");
```

Or straight from Playwright, without the SDK:

```bash
npx browserdock start --id scraper --headless
npx browserdock connect scraper     # prints ws://127.0.0.1:9700/cdp/scraper?signingKey=…
```

## The app

- **Live**: every running session with a live picture, tabs and an address bar. **Take control** lets you click and type yourself, for example to sign in. Only one person controls a browser at a time.
- **Inspector**: Activity (agent actions), Network (requests, blocking, headers, offline), Console (logs, warnings, errors), Downloads, and Session (settings, memory, CDP and Selenium connect URLs).
- **Recordings**: replay with a timeline of actions; export to MP4 when ffmpeg is installed.
- **Profiles**: saved logins.
- **Settings**: agent setup snippets, Browserbase SDK snippets, CAPTCHA/search/proxy/ffmpeg status, extensions, tokens and share links.

Browserbase-style debugger URLs (`sessions.debug()`) open the same live view without the sidebar or inspector, suitable for an iframe.
