# Stealth and CAPTCHAs

## Stealth mode

On by default for every session; turn it off with `--no-stealth` (server-wide or per session) or `stealth: false`.

What it changes:

- Launch flags: no `--enable-automation`, `AutomationControlled` disabled, no infobars.
- A user agent that matches the real browser version and OS, without `HeadlessChrome`, and matching `navigator.userAgentData` brands.
- An init script that runs before page scripts in every frame: `navigator.webdriver` is `false`; `window.chrome` with `runtime`, `loadTimes` and `csi`; non-empty `navigator.plugins` and `languages`; `Permissions.query` for notifications behaves like a real browser; WebGL vendor and renderer don't reveal SwiftShader; `outerWidth`/`outerHeight` are non-zero in headless. Patched functions report `[native code]` from `toString`.
- Container sessions present as Linux; local sessions present as the host OS. Browserbase's `browserSettings.os` picks the OS explicitly.

`test/features.mjs` checks each of these. Stealth reduces common automation signals; it does not make a browser undetectable, and sites with strong bot detection may still block you. Pair it with a good residential proxy for those.

## CAPTCHA solving

browserdock detects reCAPTCHA v2, hCaptcha, Cloudflare Turnstile and image CAPTCHAs, sends them to a solving service, injects the token, and calls the widget's callback.

```bash
export BROWSERDOCK_CAPTCHA_PROVIDER=capsolver     # or 2captcha
export BROWSERDOCK_CAPTCHA_API_KEY=...
browserdock serve
```

| Provider | reCAPTCHA v2 | hCaptcha | Turnstile | Image |
| --- | --- | --- | --- | --- |
| `capsolver` | ✓ | – | ✓ | ✓ |
| `2captcha` | ✓ | ✓ | ✓ | ✓ |

- **Automatic**: sessions with `solveCaptchas` (Browserbase sessions default to on) check each page after it loads and solve any CAPTCHA they find.
- **On demand**: `browser_solve_captcha`, `POST /api/sessions/:id/solve_captcha`.
- **Image CAPTCHAs**: pass `captchaImageSelector` and `captchaInputSelector`.

Like Browserbase, the page console gets `browserbase-solving-started` and `browserbase-solving-finished`, so existing code that waits for those messages works. `BROWSERDOCK_CAPTCHA_URL` points at a compatible self-hosted API.

## Ad blocking and allowed domains

- `blockAds` drops requests to a built-in list of ad and tracker hosts.
- `allowedDomains` (e.g. `["example.com", "*.example.org"]`) blocks navigation and requests to every other domain. Useful to keep agents on task.

Both can also be changed on a running session with `browser_network`.
