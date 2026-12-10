# CLI

Every command talks to the running server (starting one in the background if needed). Add `-s <id>` to target a session, `--json` for machine-readable output, and `--url`/`--token` for a remote server.

## Server

```bash
browserdock serve [--open] [--headless] [--isolation container] [--remote | --auth] [--public-url URL]
                  [--max-sessions N] [--idle-timeout S] [--session-timeout S] [--max-session-memory MB]
                  [--proxy URL] [--no-stealth] [--plugin path]
browserdock mcp                      # MCP over stdio; accepts the same limit flags
browserdock install [--container]    # Playwright's Chromium, or the container image
browserdock cleanup                  # remove leftover containers
```

## Sessions

```bash
browserdock start --id research --profile work --proxy http://u:p@host:8080 \
  --locale de-DE --timezone Europe/Berlin --geo 52.52,13.40 --viewport 1440x900 \
  --block-ads --allow-domain example.com --solve-captchas --timeout 900 --record
browserdock connect research         # CDP URL for Playwright/Puppeteer; Selenium URL on stderr
browserdock sessions
browserdock stop research
browserdock profiles
browserdock extension upload ./my-extension.zip
```

## Driving a browser

```bash
browserdock open github.com/trending
browserdock snapshot
browserdock click e14
browserdock type "#q" "playwright" --submit
browserdock press Enter
browserdock text --max 2000
browserdock screenshot -o page.png --full
browserdock wait --text "Results"
browserdock eval "document.title"
browserdock tab new example.com && browserdock tab list
browserdock upload "#avatar" ./me.png
browserdock downloads
browserdock network --block-type image --block "*doubleclick*"
browserdock requests --failed
browserdock console --errors
browserdock logs
browserdock run markdown '{"max_chars": 5000}'
```

## Recordings

```bash
browserdock record start && browserdock record stop
browserdock recordings
browserdock export <recording-id> -o run.mp4
```

## Web

```bash
browserdock fetch https://example.com
browserdock search "browser automation" -n 5
```

## Access

```bash
browserdock token create "Priya" --role operator
browserdock token list
browserdock token revoke <id>
browserdock share research --control --ttl 4
browserdock plugins
```
