# Configuration

| Flag | Environment | Default | |
| --- | --- | --- | --- |
| `-p, --port` | `BROWSERDOCK_PORT` | `9700` | Server port |
| `--host` | `BROWSERDOCK_HOST` | `127.0.0.1` | Interface to bind (`0.0.0.0` with `--remote`) |
| `--url` | `BROWSERDOCK_URL` | – | Talk to a remote server |
| `--token` | `BROWSERDOCK_TOKEN` | – | Access token for that server |
| `--remote` | – | off | Self-hosted mode: bind all interfaces, require tokens, headless, idle timeout 30 min |
| `--auth` | – | off | Require tokens locally too |
| `--public-url` | – | – | Public address for connect, debugger and share URLs |
| – | `BROWSERDOCK_ADMIN_TOKEN` | – | Preset admin token (16+ chars) for `--remote`/`--auth` |
| `--headless` | – | off | Start sessions without a window |
| `--isolation` | – | `local` | `local` or `container` |
| `--container-runtime` | `BROWSERDOCK_CONTAINER_RUNTIME` | Docker default | e.g. `runsc`, `kata-runtime` |
| – | `BROWSERDOCK_CONTAINER_MEMORY`, `BROWSERDOCK_CONTAINER_CPUS` | `2g`, `2` | Per-container limits |
| `--max-sessions` | `BROWSERDOCK_MAX_SESSIONS` | `10` | Browsers running at once; the rest queue |
| `--idle-timeout` | – | off (`1800` remote) | Seconds before unused sessions stop |
| `--session-timeout` | – | unlimited | Default session lifetime in seconds |
| `--max-session-memory` | – | off | Stop sessions above this many MB |
| `--proxy` | `BROWSERDOCK_PROXY` | – | Default proxy for sessions |
| `--no-stealth` | – | stealth on | Turn stealth off by default |
| `--plugin` | – | – | Load a plugin (repeatable) |
| – | `BROWSERDOCK_EXECUTABLE` | auto | A specific Chromium-based browser |
| – | `BROWSERDOCK_HOME` | `~/.browserdock` | Profiles, recordings, downloads, extensions, drivers, config |
| – | `BROWSERDOCK_CAPTCHA_PROVIDER`, `BROWSERDOCK_CAPTCHA_API_KEY`, `BROWSERDOCK_CAPTCHA_URL` | – | CAPTCHA solver |
| – | `BROWSERDOCK_SEARCH_PROVIDER`, `BROWSERDOCK_SEARCH_API_KEY`, `BROWSERDOCK_SEARXNG_URL` | `duckduckgo` | Web search |
| – | `BROWSERDOCK_FFMPEG` | `ffmpeg` on PATH | MP4 export |
| – | `BROWSERDOCK_CHROMEDRIVER` | auto-download | ChromeDriver for Selenium |
| – | `BROWSERDOCK_DISCONNECT_GRACE_MS` | `5000` | Wait before closing a `keepAlive: false` session after its client disconnects |

## Files

```
~/.browserdock/
  config.json        tokens (hashed), share links, plugin list
  profiles/          persistent profiles and Browserbase contexts
  recordings/        frames, events, exported MP4s
  downloads/<id>/    files downloaded by each session
  uploads/<id>/      files uploaded for each session
  extensions/        uploaded extensions
  drivers/           ChromeDriver builds for Selenium
  plugins/           plugins loaded at startup
```
