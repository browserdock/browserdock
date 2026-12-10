# Connect an agent (MCP)

Install browserdock from its official installer first: `curl -fsSL https://browserdock.io/install.sh | sh`. It installs the CLI from [the public GitHub repo](https://github.com/browserdock/browserdock) and needs Node.js 20+ and npm. Windows users can download [install.ps1](https://browserdock.io/install.ps1).

**Claude Code**

```bash
claude mcp add browserdock -- browserdock mcp
```

**Claude Desktop, Cursor, Windsurf and other MCP clients**

```json
{
  "mcpServers": {
    "browserdock": { "command": "browserdock", "args": ["mcp"] }
  }
}
```

`browserdock mcp` attaches to a running `browserdock serve` if there is one, so the agent, the CLI and the app share the same browsers. Otherwise it runs the server in-process and the app still works at `http://127.0.0.1:9700`.

**MCP over HTTP** (Streamable HTTP): `http://127.0.0.1:9700/mcp`. With auth on, send `Authorization: Bearer <token>`.

**Remote server**: `browserdock --url https://browsers.example.com mcp` with `BROWSERDOCK_TOKEN` set.

## Tools

Every browser tool takes an optional `session_id`; without one it uses the `default` session, which starts on first use.

| Tool | What it does |
| --- | --- |
| `browser_session_start` | Start a session: `profile`, `headless`, `isolation`, `record`, `proxy`, `user_agent`, `locale`, `timezone`, `geolocation`, `viewport`, `stealth`, `block_ads`, `allowed_domains`, `solve_captchas`, `extensions`, `timeout_seconds` |
| `browser_session_list`, `browser_session_stop` | Sessions |
| `browser_navigate`, `browser_back`, `browser_forward`, `browser_reload` | Navigation |
| `browser_snapshot` | Interactive elements with refs such as `e12` |
| `browser_click`, `browser_type`, `browser_press`, `browser_hover`, `browser_select`, `browser_scroll` | Interact |
| `browser_extract`, `browser_markdown` | Text, HTML, links; or the main content as Markdown |
| `browser_screenshot` | Viewport, full page or one element |
| `browser_wait` | For an element, text, URL, load state or a delay |
| `browser_info`, `browser_evaluate` | URL, title and tabs; run JavaScript |
| `browser_tabs`, `browser_tab_new`, `browser_tab_switch`, `browser_tab_close` | Tabs; popups become the active tab |
| `browser_upload`, `browser_downloads` | Files |
| `browser_network`, `browser_network_log` | Block patterns or resource types, block ads, allow only some domains, extra headers, offline; request log |
| `browser_console_logs` | Console messages and page errors |
| `browser_solve_captcha` | Solve the CAPTCHA on the page now |
| `browser_recording_start`, `browser_recording_stop` | Recordings |
| `web_search` | Search the web (no session needed) |
| `web_fetch` | Fetch a URL as Markdown, raw text or JSON (no session needed) |

Plugins add more tools as `browser_<name>`.

A `target` is a ref from the latest snapshot (`e12`), a CSS selector (`#email`) or a Playwright selector (`text=Sign in`, `role=button[name="Continue"]`). The loop that works best: navigate, snapshot, act on a ref, snapshot again.
