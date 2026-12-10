const $ = (sel, root = document) => root.querySelector(sel);

function fill(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "style") el.style.cssText = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "html") el.innerHTML = v;
      else if (v === true) el.setAttribute(k, "");
      else el.setAttribute(k, v);
    }
  }
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    el.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return el;
}

const SUPPORT_URL = "https://buymeacoffee.com/jessin";
const ICONS = {
  terminal: '<path d="M4 17l6-5-6-5M12 19h8"/>',
  plug: '<path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0V8zM12 17v5"/>',
  live: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 18v3"/>',
  rec: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M15 6l-6 6 6 6"/>',
  fwd: '<path d="M9 6l6 6-6 6"/>',
  reload: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  share: '<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.4M8.2 13.2l7.6 4.4"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3 14.5a1.5 1.5 0 0 1 2.5-1.6L8 15"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  play: '<path d="M7 5l12 7-12 7z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>',
  box: '<path d="M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8"/>',
};
function icon(name, size = 16) {
  const span = document.createElement("span");
  span.style.display = "inline-flex";
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return span.firstChild;
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const err = new Error((data && data.error) || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}
const act = (sessionId, action, args = {}) => api("POST", `/api/sessions/${encodeURIComponent(sessionId)}/${action}`, args);

function toast(message, kind = "info", ms = 3800) {
  const el = h("div", { class: `toast ${kind}` }, message);
  $("#toasts").append(el);
  setTimeout(() => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 180);
  }, ms);
}
const run = (fn) => async (...args) => {
  try { await fn(...args); } catch (err) { toast(err.message, "error"); }
};

const fmtBytes = (n) => (n == null ? "–" : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const fmtDur = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const fmtAgo = (iso) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
};
const initials = (name) => name.replace(/\(.*\)/, "").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
const hostOf = (url) => { try { return new URL(url).host || url; } catch { return url; } };

async function copy(text) {
  await navigator.clipboard.writeText(text);
  toast("Copied");
}

/* ---------- state ---------- */
const state = {
  me: null,
  info: null,
  clientId: null,
  sessions: [],
  connected: false,
  ws: null,
  view: null,
};
const canAct = () => state.me && state.me.role !== "viewer";
const isAdmin = () => state.me && state.me.role === "admin";
const session = (id) => state.sessions.find((s) => s.id === id);

/* ---------- routing ---------- */
function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [page = "live", id = null] = parts;
  return { page, id };
}
function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

/* ---------- websocket ---------- */
function connect() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  state.ws = ws;
  ws.onopen = () => {
    state.connected = true;
    renderRailFoot();
    if (state.view && state.view.onReconnect) state.view.onReconnect();
  };
  ws.onclose = () => {
    state.connected = false;
    renderRailFoot();
    setTimeout(connect, 1200);
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === "hello") state.clientId = msg.clientId;
    else if (msg.type === "sessions") {
      state.sessions = msg.sessions;
      renderRail();
    } else if (msg.type === "error") toast(msg.message, "error");
    else if (msg.type === "recorded") toast(h("span", null, "Recording saved · ", h("a", { href: `#/recordings/${msg.recording.id}` }, "Watch it")));
    if (state.view && state.view.onMessage) state.view.onMessage(msg);
  };
}
const wsSend = (msg) => state.ws && state.ws.readyState === 1 && state.ws.send(JSON.stringify(msg));

/* ---------- shell ---------- */
function renderShell() {
  const app = $("#app");
  fill(app,
    h("div", { class: "shell" },
      h("nav", { class: "rail", "aria-label": "Main" },
        h("div", { class: "brand" }, h("img", { src: "/glyph.svg", alt: "" }), h("b", null, "browserdock"), h("small", null, `v${state.info.version}`)),
        h("div", { class: "nav", id: "nav" }),
        h("div", { class: "rail-head" }, h("span", { class: "eyebrow" }, "Sessions"),
          canAct() && !state.me.sessionId ? h("button", { class: "btn ghost icon sm", title: "Start session", "aria-label": "Start session", onclick: () => newSessionModal() }, icon("plus", 15)) : null),
        h("div", { class: "rail-sessions", id: "railSessions" }),
        h("a", { class: "support", href: SUPPORT_URL, target: "_blank", rel: "noopener" }, h("span", { class: "cup" }, h("img", { src: "/buymeacoffee.svg", alt: "" })), "Buy me a coffee"),
        h("div", { class: "rail-foot", id: "railFoot" }),
      ),
      h("main", { class: "main", id: "main" }),
    ),
  );
  renderRail();
}

function renderRail() {
  const route = parseRoute();
  const nav = $("#nav");
  if (!nav) return;
  const links = [
    ["live", "Live", "live", state.sessions.length || null],
    ["recordings", "Recordings", "rec"],
  ];
  if (!state.me.sessionId) links.push(["profiles", "Profiles", "profile"], ["settings", "Settings", "settings"]);
  fill(nav,
    ...links.map(([page, label, ic, count]) =>
      h("a", { href: `#/${page}`, "aria-current": route.page === page ? "page" : null }, icon(ic), label, count ? h("span", { class: "count" }, count) : null),
    ),
  );
  const list = $("#railSessions");
  if (!state.sessions.length) {
    fill(list, h("p", { class: "faint", style: "padding:6px 8px;margin:0;font-size:12px" }, "No sessions running."));
  } else {
    fill(list,
      ...state.sessions.map((s) => {
        const current = (route.page === "live" || route.page === "embed") && (route.id || (state.view && state.view.sessionId)) === s.id;
        const fresh = state.seenSessions && !state.seenSessions.has(s.id);
        return h("a", { class: `scard${fresh ? " enter" : ""}`, href: `#/live/${encodeURIComponent(s.id)}`, "aria-current": String(current) },
          h("span", { class: "thumb", style: s.preview ? `background-image:url('/api/sessions/${encodeURIComponent(s.id)}/frame?${Math.floor(Date.now() / 5000)}')` : null },
            s.recording ? h("span", { class: "rec-dot live rec-dot" }) : null),
          h("span", { style: "min-width:0" },
            h("b", null, s.id, s.isolation === "container" ? h("span", { class: "faint", title: "Container isolation" }, icon("box", 12)) : null),
            h("small", null, s.title || hostOf(s.url) || "about:blank")),
        );
      }),
    );
  }
  state.seenSessions = new Set(state.sessions.map((s) => s.id));
  renderRailFoot();
  if (state.view && state.view.onSessions) state.view.onSessions();
}

function renderRailFoot() {
  const foot = $("#railFoot");
  if (!foot) return;
  fill(foot,
    h("span", { class: `conn-dot ${state.connected ? "on" : ""}` }),
    h("span", null, state.connected ? state.me.name === "local" ? "Local · connected" : `${state.me.name} · ${state.me.role}` : "Reconnecting…"),
    state.info.limits ? h("span", { class: "faint tnum", style: "margin-left:auto", title: "Running sessions / limit" }, `${state.sessions.length}/${state.info.limits.maxSessions}`) : null,
    state.info.auth ? h("button", { class: "btn ghost icon sm", title: "Sign out", "aria-label": "Sign out", onclick: run(async () => { await api("POST", "/api/logout"); location.reload(); }) }, icon("logout", 15)) : null,
  );
}

function render() {
  if (state.view && state.view.destroy) state.view.destroy();
  state.view = null;
  const route = parseRoute();
  document.body.classList.toggle("embed", route.page === "embed");
  const main = $("#main");
  if (route.page === "recordings" && route.id) state.view = playerView(main, route.id);
  else if (route.page === "recordings") state.view = recordingsView(main);
  else if (route.page === "profiles") state.view = profilesView(main);
  else if (route.page === "settings") state.view = settingsView(main);
  else state.view = liveView(main, route.id, { embed: route.page === "embed" });
  renderRail();
}

/* ---------- new session modal ---------- */
async function newSessionModal(preset = {}) {
  const profiles = await api("GET", "/api/profiles").catch(() => []);
  const docker = !!state.info.docker;
  let isolation = preset.isolation || state.info.defaultIsolation || "local";
  if (isolation === "container" && !docker) isolation = "local";
  let headless = false;
  const seg = (options, get, set) =>
    h("div", { class: "seg", role: "group" },
      options.map(([value, label, disabled]) =>
        h("button", {
          type: "button", "aria-pressed": String(get() === value), disabled,
          onclick: (e) => { set(value); [...e.currentTarget.parentNode.children].forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget))); },
        }, label)));
  const idInput = h("input", { class: "input mono", name: "id", placeholder: "random", autocomplete: "off", spellcheck: "false" });
  const profileInput = h("input", { class: "input mono", name: "profile", list: "profileList", placeholder: "none (ephemeral)", value: preset.profile || "", autocomplete: "off", spellcheck: "false" });
  const recordInput = h("input", { type: "checkbox", name: "record" });
  const adv = {
    proxy: h("input", { class: "input mono", placeholder: state.info.proxy ? "server default" : "http://user:pass@host:8080", autocomplete: "off", spellcheck: "false" }),
    userAgent: h("input", { class: "input mono", placeholder: "matches the browser", autocomplete: "off", spellcheck: "false" }),
    locale: h("input", { class: "input mono", placeholder: "e.g. de-DE", autocomplete: "off", spellcheck: "false" }),
    timezone: h("input", { class: "input mono", placeholder: Intl.DateTimeFormat().resolvedOptions().timeZone, autocomplete: "off", spellcheck: "false" }),
    viewport: h("input", { class: "input mono", placeholder: "1280x800", autocomplete: "off", spellcheck: "false", pattern: "\\d+x\\d+" }),
    timeout: h("input", { class: "input mono", type: "number", min: "10", placeholder: "no limit", inputmode: "numeric" }),
    allowed: h("input", { class: "input mono", placeholder: "any site, or e.g. example.com, *.example.org", autocomplete: "off", spellcheck: "false" }),
    stealth: h("input", { type: "checkbox", checked: true }),
    blockAds: h("input", { type: "checkbox" }),
    captchas: h("input", { type: "checkbox", disabled: !state.info.captcha }),
  };
  const extBoxes = (state.info.extensions || []).map((x) => [x, h("input", { type: "checkbox", value: x.id })]);
  const submit = h("button", { class: "btn primary", type: "submit" }, "Start session");
  const close = () => {
    scrim.classList.add("leaving");
    setTimeout(() => scrim.remove(), 140);
  };
  const advancedOptions = () => {
    const o = {};
    const v = (el) => el.value.trim();
    if (v(adv.proxy)) o.proxy = v(adv.proxy);
    if (v(adv.userAgent)) o.userAgent = v(adv.userAgent);
    if (v(adv.locale)) o.locale = v(adv.locale);
    if (v(adv.timezone)) o.timezone = v(adv.timezone);
    const vp = v(adv.viewport).match(/^(\d+)\s*x\s*(\d+)$/);
    if (vp) o.viewport = { width: Number(vp[1]), height: Number(vp[2]) };
    if (Number(adv.timeout.value) > 0) o.timeout = Number(adv.timeout.value);
    const domains = v(adv.allowed).split(/[\s,]+/).filter(Boolean);
    if (domains.length) o.allowedDomains = domains;
    o.stealth = adv.stealth.checked;
    if (adv.blockAds.checked) o.blockAds = true;
    if (adv.captchas.checked) o.solveCaptchas = true;
    const ext = extBoxes.filter(([, b]) => b.checked).map(([x]) => x.id);
    if (ext.length) o.extensions = ext;
    return o;
  };
  const form = h("form", {
    onsubmit: run(async (e) => {
      e.preventDefault();
      submit.disabled = true;
      fill(submit, h("span", { class: "spinner", style: "width:14px;height:14px" }), isolation === "container" ? "Starting container…" : "Starting…");
      try {
        const s = await api("POST", "/api/sessions", {
          id: idInput.value.trim() || undefined,
          profile: profileInput.value.trim() || undefined,
          isolation,
          headless: isolation === "container" ? true : headless,
          record: recordInput.checked,
          ...advancedOptions(),
        });
        close();
        go(`#/live/${encodeURIComponent(s.id)}`);
      } finally {
        submit.disabled = false;
        fill(submit, "Start session");
      }
    }),
  },
    h("label", { class: "field" }, h("span", null, "Name"), idInput),
    h("label", { class: "field" }, h("span", null, "Profile"), profileInput,
      h("datalist", { id: "profileList" }, profiles.map((p) => h("option", { value: p.name }))),
      h("small", null, "Name a profile to keep cookies and logins between sessions. Leave empty and everything is deleted when the session stops.")),
    h("div", { class: "field" }, h("span", null, "Runs in"),
      seg([["local", "This computer"], ["container", "Container", !docker]], () => isolation, (v) => (isolation = v)),
      h("small", null, docker ? "Container sessions run Chromium inside Docker, isolated from your files and network." : "Start Docker to run sessions in an isolated container.")),
    h("div", { class: "field" }, h("span", null, "Window"),
      seg([[false, "Visible"], [true, "Headless"]], () => headless, (v) => (headless = v))),
    h("label", { class: "check" }, recordInput, "Record this session"),
    h("details", { class: "advanced" },
      h("summary", null, "Network, identity and limits"),
      h("div", { class: "adv-grid" },
        h("label", { class: "field wide" }, h("span", null, "Proxy"), adv.proxy),
        h("label", { class: "field" }, h("span", null, "Locale"), adv.locale),
        h("label", { class: "field" }, h("span", null, "Timezone"), adv.timezone),
        h("label", { class: "field" }, h("span", null, "Viewport"), adv.viewport),
        h("label", { class: "field" }, h("span", null, "Stop after (seconds)"), adv.timeout),
        h("label", { class: "field wide" }, h("span", null, "User agent"), adv.userAgent),
        h("label", { class: "field wide" }, h("span", null, "Only allow these sites"), adv.allowed),
        h("div", { class: "wide checks" },
          h("label", { class: "check" }, adv.stealth, "Stealth mode"),
          h("label", { class: "check" }, adv.blockAds, "Block ads and trackers"),
          h("label", { class: "check", title: state.info.captcha ? "" : "Set BROWSERDOCK_CAPTCHA_PROVIDER and BROWSERDOCK_CAPTCHA_API_KEY on the server" }, adv.captchas, state.info.captcha ? `Solve CAPTCHAs (${state.info.captcha})` : "Solve CAPTCHAs (no solver configured)")),
        extBoxes.length ? h("div", { class: "field wide" }, h("span", null, "Extensions"),
          h("div", { class: "checks" }, extBoxes.map(([x, b]) => h("label", { class: "check" }, b, x.name || x.fileName)))) : null)),
    h("footer", null, h("button", { class: "btn ghost", type: "button", onclick: close }, "Cancel"), submit),
  );
  const scrim = h("div", { class: "scrim", onclick: (e) => e.target === scrim && close() },
    h("div", { class: "modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "nsTitle" },
      h("header", null, h("h2", { id: "nsTitle" }, "Start a browser session"), h("p", null, "A fresh browser that you and your agents can drive together.")),
      form));
  scrim.addEventListener("keydown", (e) => e.key === "Escape" && close());
  document.body.append(scrim);
  idInput.focus();
}

/* ---------- live view ---------- */
function liveView(main, routeId, opts = {}) {
  let sessionId = routeId || (state.sessions[0] && state.sessions[0].id) || null;
  let logs = [];
  let consoleLog = [];
  let consoleLevel = "all";
  let connectInfo = null;
  const network = new Map();
  let downloads = [];
  let frameSize = { width: 1280, height: 800 };
  let controlling = false;
  let inspectorTab = "activity";
  let tallyTimer, netTimer, recTimer;
  let netFilter = "";
  let netType = "all";
  let watching = null;
  let lastTabsKey = "";

  const view = { sessionId };
  const img = h("img", { alt: "Live view of the browser", draggable: "false", tabindex: "0" });
  const stage = h("div", { class: "stage" });
  const overlay = h("div", { class: "overlay" });
  const viewport = h("div", { class: "viewport", hidden: true }, img);
  const placeholder = h("div", { class: "placeholder" });
  stage.append(viewport, overlay, placeholder);
  const tabsBar = h("div", { class: "tabs", role: "tablist", "aria-label": "Browser tabs" });
  const urlInput = h("input", { "aria-label": "Address", spellcheck: "false", autocomplete: "off", placeholder: "Enter a URL" });
  const tally = h("span", { class: "tally", title: "Lights up when the agent acts" });
  const recBtn = h("button", { class: "btn rec" });
  const shareBtn = h("button", { class: "btn", title: "Share this session" }, icon("share", 15), "Share");
  const controlBtn = h("button", { class: "btn control", "aria-pressed": "false" });
  const toolbar = h("div", { class: "toolbar" },
    h("button", { class: "btn ghost icon", title: "Back", "aria-label": "Back", onclick: run(() => act(sessionId, "back")) }, icon("back")),
    h("button", { class: "btn ghost icon", title: "Forward", "aria-label": "Forward", onclick: run(() => act(sessionId, "forward")) }, icon("fwd")),
    h("button", { class: "btn ghost icon", title: "Reload", "aria-label": "Reload", onclick: run(() => act(sessionId, "reload")) }, icon("reload", 15)),
    h("div", { class: "addr" }, tally, urlInput),
    recBtn, shareBtn, controlBtn,
  );
  const inspectorTabs = h("div", { class: "itabs", role: "tablist" });
  const inspectorBody = h("div", { class: "ibody" });
  const inspector = h("aside", { class: "inspector", "aria-label": "Inspector" }, inspectorTabs, inspectorBody);
  const stageCol = h("div", { class: "stage-col" }, tabsBar, toolbar, stage);
  const root = h("div", { class: `live${opts.embed ? " embedded" : ""}` }, stageCol, inspector);
  fill(main, root);

  function setPlaceholder() {
    const hasFrame = !!img.getAttribute("src");
    viewport.hidden = !hasFrame;
    if (!sessionId) {
      tabsBar.hidden = true; toolbar.hidden = true; inspector.hidden = true; root.classList.add("no-inspector");
      placeholder.hidden = false;
      fill(placeholder,
        h("h2", null, "No browsers running yet"),
        h("p", null, "Start one here, or ask a connected agent to open a page. New sessions show up the moment they start, and you can watch every action live."),
        h("div", { class: "row" },
          canAct() && !state.me.sessionId ? h("button", { class: "btn primary", onclick: () => newSessionModal() }, icon("plus", 15), "Start session") : null,
          !state.me.sessionId ? h("a", { class: "btn", href: "#/settings" }, "Connect an agent") : null),
      );
      return;
    }
    tabsBar.hidden = false; toolbar.hidden = false; inspector.hidden = false; root.classList.remove("no-inspector");
    placeholder.hidden = hasFrame;
    if (!hasFrame) fill(placeholder, h("div", { class: "spinner", style: "margin:0 auto 12px" }), h("p", null, "Waiting for the first frame…"));
  }

  function watch() {
    if (watching === sessionId) return;
    watching = sessionId;
    logs = []; network.clear(); downloads = []; consoleLog = []; connectInfo = null; controlling = false;
    img.removeAttribute("src");
    setPlaceholder();
    wsSend({ type: "watch", sessionId });
    renderInspector();
  }

  function updateChrome() {
    const s = session(sessionId);
    if (!s) return;
    const key = JSON.stringify(s.tabs.map((t) => [t.id, t.title, t.url, t.active]));
    if (key !== lastTabsKey) {
      lastTabsKey = key;
      fill(tabsBar,
        ...s.tabs.map((t) =>
          h("div", { class: "tab", role: "tab", "aria-selected": String(t.active), title: t.url, tabindex: "0",
            onclick: run(() => !t.active && act(sessionId, "tab_switch", { tab: t.id })),
            onkeydown: (e) => e.key === "Enter" && !t.active && run(() => act(sessionId, "tab_switch", { tab: t.id }))() },
            h("span", null, t.title || hostOf(t.url) || "New tab"),
            canAct() ? h("button", { class: "x", "aria-label": `Close ${t.title || "tab"}`, onclick: run(async (e) => { e.stopPropagation(); await act(sessionId, "tab_close", { tab: t.id }); }) }, icon("x", 12)) : null)),
        canAct() ? h("button", { class: "btn ghost icon sm tab-new", "aria-label": "New tab", title: "New tab", onclick: run(() => act(sessionId, "tab_new")) }, icon("plus", 14)) : null,
      );
    }
    if (document.activeElement !== urlInput) urlInput.value = s.url === "about:blank" ? "" : s.url;
    urlInput.readOnly = !canAct();

    clearInterval(recTimer);
    recBtn.hidden = !canAct();
    if (s.recording) {
      recBtn.className = "btn rec on";
      const tick = () => fill(recBtn, h("span", { class: "rec-dot live" }), h("span", { class: "tnum" }, fmtDur(Date.now() - Date.parse(s.recording.startedAt))), "Stop");
      tick();
      recTimer = setInterval(tick, 1000);
      recBtn.onclick = run(() => act(sessionId, "recording_stop"));
    } else {
      recBtn.className = "btn rec";
      fill(recBtn, h("span", { class: "rec-dot" }), "Record");
      recBtn.onclick = run(() => act(sessionId, "recording_start"));
    }
    shareBtn.hidden = !canAct() || state.me.kind === "share";

    controlling = !!state.clientId && s.controllerId === state.clientId;
    const lockedByOther = !!s.controllerId && !controlling;
    controlBtn.hidden = !canAct();
    controlBtn.disabled = lockedByOther;
    controlBtn.setAttribute("aria-pressed", String(controlling));
    fill(controlBtn, icon("hand", 15), controlling ? "Release control" : lockedByOther ? `${s.controller} has control` : "Take control");
    stage.classList.toggle("control", controlling);

    fill(overlay,
      s.recording ? h("span", { class: "pill" }, h("span", { class: "rec-dot live" }), "Recording") : null,
      s.isolation === "container" ? h("span", { class: "pill" }, icon("box", 13), "Container") : null,
      s.network.offline ? h("span", { class: "pill" }, "Offline") : null,
      h("span", { class: "right" },
        s.watchers.map((w) => h("span", { class: `avatar ${s.controller === w.name ? "ctl" : ""}`, title: `${w.name}${s.controller === w.name ? " · in control" : " · watching"}` }, initials(w.name)))),
    );
  }

  controlBtn.onclick = () => {
    wsSend({ type: "control", take: !controlling });
    if (!controlling) img.focus();
  };

  urlInput.addEventListener("keydown", run(async (e) => {
    if (e.key !== "Enter" || !urlInput.value.trim()) return;
    urlInput.blur();
    await act(sessionId, "navigate", { url: urlInput.value.trim() });
  }));

  shareBtn.onclick = (e) => sharePopover(e.currentTarget, sessionId);

  function pulse() {
    tally.classList.add("on");
    clearTimeout(tallyTimer);
    tallyTimer = setTimeout(() => tally.classList.remove("on"), 450);
  }

  /* input forwarding */
  const point = (e) => {
    const r = img.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * frameSize.width) / r.width, y: ((e.clientY - r.top) * frameSize.height) / r.height };
  };
  const buttons = ["left", "middle", "right"];
  img.addEventListener("contextmenu", (e) => controlling && e.preventDefault());
  img.addEventListener("mousedown", (e) => {
    if (!controlling) return;
    e.preventDefault(); img.focus();
    wsSend({ type: "mouse", event: "down", ...point(e), button: buttons[e.button], clickCount: e.detail || 1 });
  });
  img.addEventListener("mouseup", (e) => controlling && wsSend({ type: "mouse", event: "up", ...point(e), button: buttons[e.button], clickCount: e.detail || 1 }));
  let lastMove = 0;
  img.addEventListener("mousemove", (e) => {
    if (!controlling || Date.now() - lastMove < 40) return;
    lastMove = Date.now();
    wsSend({ type: "mouse", event: "move", ...point(e) });
  });
  img.addEventListener("wheel", (e) => {
    if (!controlling) return;
    e.preventDefault();
    wsSend({ type: "wheel", dx: e.deltaX, dy: e.deltaY, ...point(e) });
  }, { passive: false });
  img.addEventListener("keydown", (e) => {
    if (!controlling) return;
    e.preventDefault();
    const mods = [];
    if (e.ctrlKey) mods.push("Control");
    if (e.altKey) mods.push("Alt");
    if (e.metaKey) mods.push("Meta");
    const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
    wsSend({ type: "key", key: [...mods, e.key === " " ? "Space" : e.key].join("+"), text: printable ? e.key : undefined });
  });

  /* inspector */
  function renderInspector() {
    const tabs = [
      ["activity", "Activity", logs.length],
      ["network", "Network", network.size],
      ["console", "Console", consoleLog.filter((e) => e.type === "error").length],
      ["downloads", "Files", downloads.length],
      ["session", "Session"],
    ];
    fill(inspectorTabs, ...tabs.map(([id, label, n]) =>
      h("button", { role: "tab", "aria-selected": String(inspectorTab === id), onclick: () => { inspectorTab = id; renderInspector(); } },
        label, n ? h("span", { class: "n" }, n > 999 ? "999+" : n) : null)));
    if (inspectorTab === "activity") renderActivity();
    else if (inspectorTab === "network") renderNetwork();
    else if (inspectorTab === "downloads") renderDownloads();
    else if (inspectorTab === "console") renderConsole();
    else renderSessionPanel();
  }

  const consoleRow = (e) =>
    h("div", { class: `con-row ${e.type}` },
      h("span", { class: "lvl" }, e.type === "warning" ? "warn" : e.type),
      h("span", { class: "msg" }, e.text),
      h("span", { class: "src", title: e.url || "" }, `${e.tab} · ${new Date(e.ts).toLocaleTimeString()}`));
  function renderConsole() {
    const levels = h("div", { class: "seg sm", role: "group", "aria-label": "Level" },
      [["all", "All"], ["error", "Errors"], ["warning", "Warnings"], ["log", "Logs"]].map(([v, l]) =>
        h("button", { type: "button", "aria-pressed": String(consoleLevel === v), onclick: () => { consoleLevel = v; renderConsole(); } }, l)));
    const rows = consoleLog.filter((e) => consoleLevel === "all" || e.type === consoleLevel || (consoleLevel === "log" && !["error", "warning"].includes(e.type)));
    const list = h("div", { class: "con-list" }, rows.length ? rows.slice(-300).reverse().map(consoleRow) : h("div", { class: "empty-note" }, "console.log, warnings and page errors show up here."));
    fill(inspectorBody, h("div", { class: "net-filter" }, levels), list);
  }

  const logRow = (e, fresh) =>
    h("div", { class: `log-entry ${e.ok ? "" : "fail"} ${fresh ? "fresh" : ""}` },
      h("div", { class: "top" }, h("time", null, new Date(e.ts).toLocaleTimeString([], { hour12: false })), h("span", { class: "act" }, e.action), h("span", { class: "ms" }, `${e.ms}ms`)),
      e.summary ? h("div", { class: "args" }, e.summary) : null,
      e.error ? h("div", { class: "err" }, e.error.split("\n")[0]) : null);

  function renderActivity() {
    if (!logs.length) return fill(inspectorBody, h("div", { class: "empty-note" }, "Agent actions show up here as they happen."));
    fill(inspectorBody, ...logs.slice().reverse().map((e) => logRow(e, false)));
  }

  function statusClass(r) {
    if (r.blocked) return "st";
    if (r.state === "failed") return "st err";
    if (r.status == null) return "st pend";
    return `st s${String(r.status)[0]}`;
  }

  const TYPES = ["image", "media", "font", "stylesheet", "script"];
  function renderNetwork() {
    const s = session(sessionId);
    if (!s) return;
    const rules = s.network;
    const apply = run(async (patch) => {
      await act(sessionId, "network", { clear: true, block: rules.block, block_types: rules.blockTypes, headers: rules.headers, offline: rules.offline, ...patch });
    });
    const patternInput = h("input", { class: "input mono", placeholder: "*ads* or tracker.com", style: "height:28px;font-size:12px" });
    const headersArea = h("textarea", { class: "input mono", rows: "3", style: "height:auto;padding:8px;font-size:12px", placeholder: "X-Debug: 1" },
      Object.entries(rules.headers).map(([k, v]) => `${k}: ${v}`).join("\n"));
    const controls = canAct() ? h("div", { class: "net-controls" },
      h("div", { class: "row" }, h("span", { class: "label" }, "Block resource types"),
        TYPES.map((t) => h("button", { class: "chip", "aria-pressed": String(rules.blockTypes.includes(t)),
          onclick: () => apply({ block_types: rules.blockTypes.includes(t) ? rules.blockTypes.filter((x) => x !== t) : [...rules.blockTypes, t] }) }, t))),
      h("div", { class: "row" }, h("span", { class: "label" }, "Block URLs"),
        rules.block.map((p) => h("span", { class: "chip" }, p, h("button", { class: "x", style: "border:0;background:none;color:inherit;cursor:pointer;padding:0;display:flex", "aria-label": `Unblock ${p}`, onclick: () => apply({ block: rules.block.filter((x) => x !== p) }) }, icon("x", 11)))),
        h("form", { style: "display:flex;gap:6px;width:100%", onsubmit: (e) => { e.preventDefault(); const v = patternInput.value.trim(); if (v) apply({ block: [...rules.block, v] }); } },
          patternInput, h("button", { class: "btn sm", type: "submit" }, "Block"))),
      h("label", { class: "check", style: "justify-content:space-between" }, h("span", null, "Offline"),
        h("span", { class: "switch" }, h("input", { type: "checkbox", checked: rules.offline, onchange: (e) => apply({ offline: e.target.checked }) }), h("i"))),
      h("details", null, h("summary", { class: "muted", style: "cursor:pointer;font-size:12px" }, `Extra request headers${Object.keys(rules.headers).length ? ` (${Object.keys(rules.headers).length})` : ""}`),
        h("div", { style: "display:grid;gap:6px;margin-top:8px" }, headersArea,
          h("button", { class: "btn sm", style: "justify-self:end", onclick: () => {
            const headers = {};
            headersArea.value.split("\n").forEach((line) => { const i = line.indexOf(":"); if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); });
            apply({ headers, clear: true });
          } }, "Apply headers")))) : null;
    const filterInput = h("input", { class: "input mono", placeholder: "Filter URLs", value: netFilter, oninput: (e) => { netFilter = e.target.value; drawList(); } });
    const typeSelect = h("select", { class: "select", style: "width:auto;height:28px;font-size:12px", onchange: (e) => { netType = e.target.value; drawList(); } },
      ["all", "document", "fetch", "xhr", "script", "stylesheet", "image", "font", "media", "failed"].map((t) => h("option", { value: t, selected: t === netType }, t)));
    const list = h("div");
    function drawList() {
      let rows = [...network.values()];
      if (netFilter) rows = rows.filter((r) => r.url.includes(netFilter));
      if (netType === "failed") rows = rows.filter((r) => r.state === "failed" || r.status >= 400);
      else if (netType !== "all") rows = rows.filter((r) => r.type === netType);
      rows = rows.slice(-300).reverse();
      if (!rows.length) return fill(list, h("div", { class: "empty-note" }, network.size ? "No requests match." : "Requests appear here as pages load."));
      fill(list, ...rows.map((r) =>
        h("div", { class: `req ${r.blocked ? "blocked" : ""}`, title: `${r.method} ${r.url}${r.error ? `\n${r.error}` : ""}` },
          h("span", { class: statusClass(r) }, r.blocked ? "BLK" : r.state === "failed" ? "ERR" : r.status ?? "…"),
          h("span", { class: "type" }, r.method),
          h("span", { class: "url" }, r.url.replace(/^https?:\/\//, "")),
          h("span", { class: "ms" }, r.ms != null ? `${r.ms}ms` : ""))));
    }
    drawList();
    view.drawNetworkList = drawList;
    fill(inspectorBody, controls || "", h("div", { class: "net-filter" }, filterInput, typeSelect), list);
  }

  function renderDownloads() {
    if (!downloads.length) return fill(inspectorBody, h("div", { class: "empty-note" }, "Files the browser downloads are saved here."));
    fill(inspectorBody, ...downloads.slice().reverse().map((d) =>
      h("div", { class: "dl" },
        h("span", { class: "ico" }, icon("file", 15)),
        h("span", { style: "min-width:0" }, h("b", { title: d.path }, d.name), h("small", null, d.state === "done" ? `${fmtBytes(d.size)} · ${fmtAgo(d.ts)}` : d.state === "failed" ? d.error || "Failed" : "Saving…")),
        d.state === "done" ? h("a", { class: "btn ghost icon sm", href: `/api/sessions/${encodeURIComponent(sessionId)}/downloads/${encodeURIComponent(d.name)}`, "aria-label": `Download ${d.name}`, title: "Download" }, icon("download", 15)) : null)));
  }

  function renderSessionPanel() {
    const s = session(sessionId);
    if (!s) return;
    const st = s.settings || {};
    const rules = s.network || {};
    const extras = [
      st.proxy ? ["Proxy", st.proxy] : null,
      st.userAgent ? ["User agent", st.userAgent] : null,
      st.locale ? ["Locale", st.locale] : null,
      st.timezone ? ["Timezone", st.timezone] : null,
      rules.allowedDomains && rules.allowedDomains.length ? ["Allowed sites", rules.allowedDomains.join(", ")] : null,
      ["Protection", [st.stealth ? "stealth" : "no stealth", rules.blockAds ? "ad blocking" : null, st.solveCaptchas ? "CAPTCHA solving" : null].filter(Boolean).join(" · ")],
      s.memoryMB != null ? ["Memory", `${s.memoryMB} MB${st.memoryLimitMB ? ` of ${st.memoryLimitMB} MB` : ""}`] : null,
      s.expiresAt ? ["Stops at", new Date(s.expiresAt).toLocaleTimeString()] : null,
      ["CDP clients", String(s.cdpClients || 0)],
    ].filter(Boolean);
    const connectBox = h("div", { class: "connect" });
    const drawConnect = () => {
      if (!canAct()) return fill(connectBox);
      if (!connectInfo) {
        return fill(connectBox, h("button", { class: "btn sm", onclick: run(async () => {
          connectInfo = await api("GET", `/api/sessions/${encodeURIComponent(s.id)}/connect`);
          drawConnect();
        }) }, icon("plug", 14), "Show connect URLs"));
      }
      const row = (label, text, hint) => h("div", { class: "field" }, h("span", null, label),
        h("div", { class: "secret" }, h("code", null, text), h("button", { type: "button", class: "btn ghost icon sm", "aria-label": `Copy ${label}`, onclick: () => copy(text) }, icon("copy", 14))),
        hint ? h("small", { class: "faint" }, hint) : null);
      fill(connectBox,
        row("CDP (Playwright, Puppeteer)", connectInfo.connectUrl, "chromium.connectOverCDP(url) · puppeteer.connect({ browserWSEndpoint: url })"),
        row("Selenium remote URL", connectInfo.seleniumRemoteUrl));
    };
    drawConnect();
    fill(inspectorBody, h("div", { class: "ipad" },
      h("dl", { class: "kv" },
        h("dt", null, "Session"), h("dd", null, s.id),
        h("dt", null, "Profile"), h("dd", null, s.profile ? s.profile : "Ephemeral, deleted on stop"),
        h("dt", null, "Runs in"), h("dd", null, s.isolation === "container" ? "Docker container" : "This computer"),
        h("dt", null, "Window"), h("dd", null, s.headless ? "Headless" : "Visible"),
        h("dt", null, "Started"), h("dd", null, new Date(s.createdAt).toLocaleString()),
        h("dt", null, "Watching"), h("dd", null, s.watchers.map((w) => w.name).join(", ") || "–"),
        h("dt", null, "MCP"), h("dd", null, `session_id: "${s.id}"`),
        ...extras.flatMap(([k, v]) => [h("dt", null, k), h("dd", null, v)])),
      connectBox,
      canAct() ? h("button", { class: "btn danger", style: "justify-self:start", onclick: run(async () => {
        if (!confirm(`Stop session "${s.id}"?${s.profile ? "" : " Its cookies and storage will be deleted."}`)) return;
        await api("DELETE", `/api/sessions/${encodeURIComponent(s.id)}`);
      }) }, icon("stop", 14), "Stop session") : null));
  }

  view.onMessage = (msg) => {
    if (msg.type === "frame" && msg.sessionId === sessionId) {
      frameSize = { width: msg.width, height: msg.height };
      img.src = `data:image/jpeg;base64,${msg.data}`;
      if (viewport.hidden) setPlaceholder();
    } else if (msg.type === "snapshot" && msg.sessionId === sessionId) {
      logs = msg.logs;
      network.clear();
      msg.network.forEach((r) => network.set(r.id, r));
      downloads = msg.downloads;
      consoleLog = msg.console || [];
      renderInspector();
    } else if (msg.type === "console" && msg.sessionId === sessionId) {
      consoleLog.push(msg.entry);
      if (consoleLog.length > 500) consoleLog.shift();
      if (inspectorTab === "console") {
        clearTimeout(view.conTimer);
        view.conTimer = setTimeout(renderConsole, 150);
      }
    } else if (msg.type === "log" && msg.entry.sessionId === sessionId) {
      logs.push(msg.entry);
      if (logs.length > 300) logs.shift();
      pulse();
      if (inspectorTab === "activity") {
        const empty = inspectorBody.querySelector(".empty-note");
        if (empty) empty.remove();
        inspectorBody.prepend(logRow(msg.entry, true));
        setTimeout(() => inspectorBody.querySelector(".fresh")?.classList.remove("fresh"), 2400);
      }
      const n = inspectorTabs.querySelector(".n");
      if (n) n.textContent = logs.length;
    } else if (msg.type === "network" && msg.sessionId === sessionId) {
      msg.entries.forEach((r) => network.set(r.id, r));
      if (network.size > 1000) [...network.keys()].slice(0, network.size - 1000).forEach((k) => network.delete(k));
      if (inspectorTab === "network" && view.drawNetworkList) {
        clearTimeout(netTimer);
        netTimer = setTimeout(() => view.drawNetworkList(), 200);
      }
    } else if (msg.type === "downloads" && msg.sessionId === sessionId) {
      const before = downloads.filter((d) => d.state === "done").length;
      downloads = msg.downloads;
      if (downloads.filter((d) => d.state === "done").length > before) toast(`Downloaded ${downloads.at(-1).name}`);
      if (inspectorTab === "downloads") renderDownloads();
    }
  };

  let lastRulesKey = "";
  view.onSessions = () => {
    if (opts.embed) {
      if (sessionId && !session(sessionId)) {
        watching = null;
        img.removeAttribute("src");
        viewport.hidden = true;
        placeholder.hidden = false;
        fill(placeholder, h("h2", null, "Session ended"), h("p", null, `Session ${sessionId} is no longer running.`));
        return;
      }
      if (sessionId) { watch(); updateChrome(); }
      return;
    }
    if (sessionId && !session(sessionId)) {
      if (watching) toast(`Session ${sessionId} stopped`);
      sessionId = state.sessions[0] ? state.sessions[0].id : null;
      view.sessionId = sessionId;
      watching = null;
      history.replaceState(null, "", sessionId ? `#/live/${encodeURIComponent(sessionId)}` : "#/live");
    }
    if (!sessionId && state.sessions[0]) {
      sessionId = state.sessions[0].id;
      view.sessionId = sessionId;
    }
    if (!sessionId) { watching = null; img.removeAttribute("src"); setPlaceholder(); return; }
    watch();
    updateChrome();
    const s = session(sessionId);
    const rulesKey = JSON.stringify(s.network);
    if (rulesKey !== lastRulesKey) {
      lastRulesKey = rulesKey;
      if (inspectorTab === "network") renderNetwork();
    }
    if (inspectorTab === "session") renderSessionPanel();
  };
  view.onReconnect = () => { watching = null; if (sessionId) watch(); };
  view.destroy = () => { clearInterval(recTimer); if (controlling) wsSend({ type: "control", take: false }); wsSend({ type: "watch", sessionId: null }); };

  setPlaceholder();
  if (sessionId && session(sessionId)) { watch(); updateChrome(); }
  return view;
}

function sharePopover(anchor, sessionId) {
  document.querySelector(".popover")?.remove();
  let control = false;
  const ttl = h("select", { class: "select" }, [[1, "1 hour"], [24, "24 hours"], [168, "7 days"]].map(([v, l]) => h("option", { value: v, selected: v === 24 }, l)));
  const out = h("div");
  const pop = h("div", { class: "popover", role: "dialog", "aria-label": "Share session" },
    h("div", null, h("b", null, "Share this session"), h("p", { class: "muted", style: "margin:2px 0 0;font-size:12px" }, "Anyone with the link can open this session in their browser.")),
    h("div", { class: "seg" },
      h("button", { type: "button", "aria-pressed": "true", onclick: (e) => { control = false; e.currentTarget.setAttribute("aria-pressed", "true"); e.currentTarget.nextSibling.setAttribute("aria-pressed", "false"); } }, "Can watch"),
      h("button", { type: "button", "aria-pressed": "false", onclick: (e) => { control = true; e.currentTarget.setAttribute("aria-pressed", "true"); e.currentTarget.previousSibling.setAttribute("aria-pressed", "false"); } }, "Can control")),
    h("label", { class: "field" }, h("span", null, "Link expires after"), ttl),
    !state.info.auth ? h("p", { class: "faint", style: "margin:0;font-size:12px" }, "This server only accepts connections from this computer. Run browserdock serve --remote to share with people on other machines.") : null,
    out,
    h("button", { class: "btn primary", onclick: run(async () => {
      const share = await api("POST", "/api/shares", { sessionId, control, ttlHours: Number(ttl.value) });
      fill(out, h("div", { class: "secret" }, h("code", null, share.url), h("button", { class: "btn ghost icon sm", "aria-label": "Copy link", onclick: () => copy(share.url) }, icon("copy", 14))));
    }) }, "Create link"),
  );
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 8}px`;
  pop.style.left = `${Math.max(12, r.right - 320)}px`;
  document.body.append(pop);
  const close = (e) => {
    if (e.type === "keydown" ? e.key === "Escape" : !pop.contains(e.target) && e.target !== anchor) {
      pop.remove();
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    }
  };
  setTimeout(() => { document.addEventListener("mousedown", close); document.addEventListener("keydown", close); });
}

/* ---------- recordings ---------- */
function recordingsView(main) {
  const body = h("div");
  fill(main, h("div", { class: "page" },
    h("div", { class: "page-head" }, h("div", null, h("h1", null, "Recordings"), h("p", null, "Replays of recorded sessions: every frame and every agent action, on one timeline."))),
    body));
  const load = run(async () => {
    const list = await api("GET", "/api/recordings");
    if (!list.length) {
      fill(body, h("div", { class: "box", style: "max-width:520px" }, h("div", { class: "box-body" },
        h("b", null, "No recordings yet"),
        h("p", { class: "muted", style: "margin:6px 0 0" }, "Press Record on a live session, start one with \"Record this session\", or have your agent call browser_recording_start."))));
      return;
    }
    fill(body, h("div", { class: "grid" }, list.map((r) =>
      h("a", { class: "rcard", href: `#/recordings/${r.id}` },
        h("div", { class: "shot", style: r.frames ? `background-image:url('/api/recordings/${r.id}/frames/${Math.max(1, Math.round(r.frames * 0.6))}')` : "" },
          h("span", { class: "dur" }, r.endedAt ? fmtDur(r.durationMs) : "● live")),
        h("div", { class: "meta" }, h("b", null, r.title || hostOf(r.url) || r.sessionId),
          h("small", null, `${r.sessionId} · ${r.actions} actions · ${fmtAgo(r.startedAt)}`))))));
  });
  load();
  return { onMessage: (m) => m.type === "recorded" && load() };
}

function playerView(main, id) {
  let rec = null;
  let t = 0;
  let playing = false;
  let speed = 1;
  let raf = 0;
  let last = 0;
  let shownFrame = 0;
  const img = h("img", { alt: "Recorded frame" });
  const timeEl = h("span", { class: "time tnum" }, "0:00 / 0:00");
  const fillBar = h("div", { class: "fill" });
  const knob = h("div", { class: "knob" });
  const scrub = h("div", { class: "scrub", role: "slider", tabindex: "0", "aria-label": "Playback position" }, h("div", { class: "track" }), fillBar, knob);
  const playBtn = h("button", { class: "btn icon", "aria-label": "Play" }, icon("play", 14));
  const speedSel = h("select", { class: "select speed", "aria-label": "Speed", onchange: (e) => (speed = Number(e.target.value)) },
    [0.5, 1, 2, 4].map((s) => h("option", { value: s, selected: s === 1 }, `${s}×`)));
  const events = h("div", { class: "ibody" });
  const title = h("h1", { style: "font-size:16px" }, "Recording");
  const sub = h("p", { class: "mono", style: "font-size:12px" });
  fill(main,
    h("div", { class: "toolbar", style: "padding:12px 18px" },
      h("a", { class: "btn ghost icon", href: "#/recordings", "aria-label": "All recordings" }, icon("back")),
      h("div", { style: "min-width:0;flex:1" }, title, sub),
      state.info.ffmpeg
        ? h("a", { class: "btn", href: `/api/recordings/${encodeURIComponent(id)}/video.mp4`, download: `browserdock-${id}.mp4`, title: "Export as MP4 video" }, icon("download", 14), "MP4")
        : h("button", { class: "btn", disabled: true, title: "Install ffmpeg on the server to export videos" }, icon("download", 14), "MP4"),
      canAct() ? h("button", { class: "btn danger", onclick: run(async () => {
        if (!confirm("Delete this recording?")) return;
        await api("DELETE", `/api/recordings/${id}`);
        go("#/recordings");
      }) }, icon("trash", 14), "Delete") : null),
    h("div", { class: "player" },
      h("div", { class: "player-stage" }, h("div", { class: "stage" }, h("div", { class: "viewport" }, img)), h("div", { class: "transport" }, playBtn, timeEl, scrub, speedSel)),
      h("aside", { class: "inspector" }, h("div", { class: "itabs" }, h("button", { "aria-selected": "true" }, "Timeline")), events)));
  title.style.margin = "0";
  sub.style.margin = "2px 0 0";
  sub.className = "mono muted";

  const duration = () => (rec ? Math.max(rec.meta.durationMs, rec.frames.at(-1)?.t ?? 0, 1) : 1);
  function frameAt(time) {
    const f = rec.frames;
    let lo = 0, hi = f.length - 1, ans = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (f[mid].t <= time) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
    return f[ans];
  }
  const preloaded = new Set();
  function preload(fromIndex) {
    for (let i = fromIndex; i < Math.min(rec.frames.length, fromIndex + 12); i++) {
      const n = rec.frames[i].n;
      if (preloaded.has(n)) continue;
      preloaded.add(n);
      new Image().src = `/api/recordings/${id}/frames/${n}`;
    }
  }
  let eventRows = [];
  function draw() {
    if (!rec || !rec.frames.length) return;
    const f = frameAt(t);
    if (f.n !== shownFrame) {
      shownFrame = f.n;
      img.src = `/api/recordings/${id}/frames/${f.n}`;
      preload(rec.frames.indexOf(f));
    }
    const pct = (t / duration()) * 100;
    fillBar.style.width = `${pct}%`;
    knob.style.left = `${pct}%`;
    scrub.setAttribute("aria-valuenow", String(Math.round(t / 1000)));
    timeEl.textContent = `${fmtDur(t)} / ${fmtDur(duration())}`;
    let currentIdx = -1;
    rec.events.forEach((e, i) => { if (e.t <= t) currentIdx = i; });
    eventRows.forEach((row, i) => { row.className = `event ${rec.events[i].ok === false ? "fail" : ""} ${i === currentIdx ? "current" : i < currentIdx ? "past" : "future"}`; });
  }
  function seek(time) { t = Math.max(0, Math.min(duration(), time)); draw(); }
  function loop(now) {
    if (!playing) return;
    t += (now - last) * speed;
    last = now;
    if (t >= duration()) { t = duration(); setPlaying(false); }
    draw();
    raf = requestAnimationFrame(loop);
  }
  function setPlaying(p) {
    playing = p;
    fill(playBtn, icon(p ? "pause" : "play", 14));
    playBtn.setAttribute("aria-label", p ? "Pause" : "Play");
    if (p) { if (t >= duration()) t = 0; last = performance.now(); raf = requestAnimationFrame(loop); } else cancelAnimationFrame(raf);
  }
  playBtn.onclick = () => setPlaying(!playing);
  const seekFromEvent = (e) => { const r = scrub.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * duration()); };
  scrub.addEventListener("pointerdown", (e) => { scrub.setPointerCapture(e.pointerId); seekFromEvent(e); });
  scrub.addEventListener("pointermove", (e) => scrub.hasPointerCapture(e.pointerId) && seekFromEvent(e));
  const onKey = (e) => {
    if (e.target.closest("input,select,textarea")) return;
    if (e.key === " ") { e.preventDefault(); setPlaying(!playing); }
    if (e.key === "ArrowRight") seek(t + 5000);
    if (e.key === "ArrowLeft") seek(t - 5000);
  };
  document.addEventListener("keydown", onKey);

  run(async () => {
    rec = await api("GET", `/api/recordings/${id}`);
    title.textContent = rec.meta.title || hostOf(rec.meta.url) || "Recording";
    sub.textContent = `${rec.meta.sessionId} · ${new Date(rec.meta.startedAt).toLocaleString()} · ${rec.meta.frames} frames · ${rec.meta.actions} actions`;
    const marks = rec.events.filter((e) => e.type === "action" || e.type === "navigate").map((e) =>
      h("span", { class: `mark ${e.ok === false ? "m-fail" : e.type === "navigate" ? "m-nav" : ""}`, style: `left:${(e.t / duration()) * 100}%` }));
    scrub.append(...marks);
    eventRows = rec.events.map((e) =>
      h("div", { class: "event", onclick: () => seek(e.t) },
        h("span", { class: "t tnum" }, fmtDur(e.t)),
        h("span", { style: "min-width:0;overflow-wrap:anywhere" },
          e.type === "action" ? [h("b", null, e.action), e.summary ? h("span", { class: "muted" }, ` ${e.summary}`) : null, e.error ? h("div", { style: "color:var(--bad)" }, e.error.split("\n")[0]) : null]
          : e.type === "navigate" ? h("span", { class: "ell", title: e.url }, h("b", { style: "color:var(--info)" }, "page "), h("span", { class: "muted" }, e.url))
          : e.type === "download" ? [h("b", null, "download "), h("span", { class: "muted" }, e.name)]
          : [h("b", null, e.type), " ", h("span", { class: "muted" }, e.url || "")])));
    fill(events, ...(eventRows.length ? eventRows : [h("div", { class: "empty-note" }, "No actions in this recording.")]));
    if (!rec.frames.length) img.replaceWith(h("div", { class: "placeholder" }, h("p", null, "This recording has no frames.")));
    seek(0);
  })();

  return { destroy: () => { cancelAnimationFrame(raf); document.removeEventListener("keydown", onKey); } };
}

/* ---------- profiles ---------- */
function profilesView(main) {
  const body = h("div", { class: "box", style: "max-width:920px" });
  fill(main, h("div", { class: "page" },
    h("div", { class: "page-head" }, h("div", null, h("h1", null, "Profiles"), h("p", null, "Saved browser profiles keep cookies, logins and site data between sessions. They live in ~/.browserdock/profiles."))),
    body));
  const load = run(async () => {
    const list = await api("GET", "/api/profiles");
    if (!list.length) {
      fill(body, h("div", { class: "box-body" }, h("b", null, "No profiles yet"),
        h("p", { class: "muted", style: "margin:6px 0 12px" }, "Start a session with a profile name, sign in to the sites you need, and stop it. Next time, the agent is already logged in."),
        canAct() ? h("button", { class: "btn primary", onclick: () => newSessionModal() }, icon("plus", 15), "Start session with a profile") : null));
      return;
    }
    fill(body, h("table", { class: "table" },
      h("thead", null, h("tr", null, h("th", null, "Name"), h("th", null, "Size"), h("th", null, "Last used"), h("th", null, "Status"), h("th"))),
      h("tbody", null, list.map((p) => h("tr", null,
        h("td", { class: "mono" }, p.name),
        h("td", { class: "mono muted" }, fmtBytes(p.size)),
        h("td", { class: "muted" }, fmtAgo(p.modifiedAt)),
        h("td", null, p.inUse ? h("a", { class: "chip ok", href: `#/live/${encodeURIComponent(p.inUse)}` }, `in use · ${p.inUse}`) : h("span", { class: "faint" }, "idle")),
        h("td", { class: "r" }, canAct() ? h("div", { style: "display:inline-flex;gap:6px" },
          !p.inUse ? h("button", { class: "btn sm", onclick: () => newSessionModal({ profile: p.name }) }, "Start session") : null,
          h("button", { class: "btn sm danger", disabled: !!p.inUse, onclick: run(async () => {
            if (!confirm(`Delete profile "${p.name}"? Its cookies and logins are removed for good.`)) return;
            await api("DELETE", `/api/profiles/${encodeURIComponent(p.name)}`);
            load();
          }) }, "Delete")) : null))))));
  });
  load();
  return { onSessions: load };
}

/* ---------- settings ---------- */
function settingsView(main) {
  const info = state.info;
  const origin = location.origin;
  const codeBlock = (text) => h("div", { class: "code" }, text, h("button", { class: "btn ghost icon sm copy", "aria-label": "Copy", onclick: () => copy(text) }, icon("copy", 14)));
  const stdioJson = JSON.stringify({ mcpServers: { browserdock: info.auth ? { command: "npx", args: ["-y", "browserdock", "--url", origin, "mcp"], env: { BROWSERDOCK_TOKEN: "<token>" } } : { command: "npx", args: ["-y", "browserdock", "mcp"] } } }, null, 2);
  const tokensBox = h("div");
  const sharesBox = h("div");
  const extBox = h("div", { class: "box-body", style: "display:grid;gap:12px" });
  const base = info.browserbaseUrl || origin;
  const keyHint = info.auth ? "<token>" : "local";
  const sdkSnippet = `import Browserbase from "@browserbasehq/sdk";
import { chromium } from "playwright-core";

const bb = new Browserbase({ apiKey: "${keyHint}", baseURL: "${base}" });
const session = await bb.sessions.create({ projectId: "default" });
const browser = await chromium.connectOverCDP(session.connectUrl);
const page = browser.contexts()[0].pages()[0];
await page.goto("https://example.com");`;
  const envSnippet = `BROWSERBASE_BASE_URL=${base}
BROWSERBASE_API_KEY=${keyHint}
BROWSERBASE_PROJECT_ID=default`;
  const status = (ok, yes, no) => h("span", { class: `chip ${ok ? "ok" : ""}` }, ok ? yes : no);
  const page = h("div", { class: "page" },
    h("div", { class: "page-head" }, h("div", null, h("h1", null, "Settings"), h("p", null, "Connect agents, manage who has access, and see what this server can do."))),
    h("div", { class: "stack" },
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Connect an agent")),
        h("div", { class: "box-body", style: "display:grid;gap:14px" },
          h("div", { class: "field" }, h("span", null, "Claude Code"), codeBlock(info.auth ? `claude mcp add browserdock -e BROWSERDOCK_TOKEN=<token> -- npx -y browserdock --url ${origin} mcp` : "claude mcp add browserdock -- npx -y browserdock mcp")),
          h("div", { class: "field" }, h("span", null, "Claude Desktop, Cursor, Windsurf and other MCP clients"), codeBlock(stdioJson)),
          h("div", { class: "field" }, h("span", null, "MCP over HTTP (Streamable HTTP)"), codeBlock(info.mcpUrl),
            info.auth ? h("small", null, "Send Authorization: Bearer <token>.") : null))),
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Browserbase-compatible API"), h("span", { class: "chip" }, "/v1")),
        h("div", { class: "box-body", style: "display:grid;gap:14px" },
          h("p", { class: "muted", style: "margin:0" }, "Code written for Browserbase runs here unchanged: point the SDK, Stagehand or plain Playwright, Puppeteer and Selenium at this server."),
          h("div", { class: "field" }, h("span", null, "Environment"), codeBlock(envSnippet)),
          h("div", { class: "field" }, h("span", null, "Node SDK + Playwright"), codeBlock(sdkSnippet)),
          h("div", { class: "field" }, h("span", null, "Python"), codeBlock(`from browserbase import Browserbase\nbb = Browserbase(api_key="${keyHint}", base_url="${base}")`)))),
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Services")),
        h("div", { class: "box-body" }, h("dl", { class: "kv" },
          h("dt", null, "Capacity"), h("dd", null, `${info.limits.running} of ${info.limits.maxSessions} sessions running${info.limits.queued ? `, ${info.limits.queued} waiting` : ""}`,
            info.limits.idleTimeoutSec ? ` · idle sessions stop after ${fmtDur(info.limits.idleTimeoutSec * 1000)}` : "",
            info.limits.maxSessionMemoryMB ? ` · ${info.limits.maxSessionMemoryMB} MB per session` : ""),
          h("dt", null, "CAPTCHA"), h("dd", null, status(!!info.captcha, `solver: ${info.captcha}`, "not configured"), info.captcha ? null : h("small", { class: "faint" }, " set BROWSERDOCK_CAPTCHA_PROVIDER and BROWSERDOCK_CAPTCHA_API_KEY")),
          h("dt", null, "Search"), h("dd", null, status(true, info.search, "")),
          h("dt", null, "Proxy"), h("dd", null, status(info.proxy, "default proxy set", "none by default"), " ", h("small", { class: "faint" }, "per-session proxies always work")),
          h("dt", null, "Video export"), h("dd", null, status(info.ffmpeg, "ffmpeg found", "install ffmpeg for MP4"))))),
      !state.me.sessionId ? h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Extensions"), h("span", { class: "chip" }, `${(info.extensions || []).length}`)), extBox) : null,
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Access"),
          h("span", { class: `chip ${info.auth ? "ok" : ""}` }, info.auth ? "Tokens required" : "Local only")),
        h("div", { class: "box-body", style: "display:grid;gap:18px" },
          !info.auth ? h("p", { class: "muted", style: "margin:0" }, "This server only accepts connections from this computer and needs no sign-in. To give teammates access, run ", h("code", { class: "mono" }, "browserdock serve --remote"), " and hand out tokens.") : null,
          isAdmin() ? tokensBox : null,
          sharesBox)),
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Plugins and tools"), h("span", { class: "chip" }, `${info.actions.length} tools`)),
        h("div", { class: "box-body", style: "display:grid;gap:14px" },
          info.plugins.length
            ? info.plugins.map((p) => h("div", null, h("b", null, p.name), p.version ? h("span", { class: "faint mono" }, ` ${p.version}`) : null,
                p.description ? h("p", { class: "muted", style: "margin:2px 0 6px" }, p.description) : null,
                h("div", { style: "display:flex;gap:6px;flex-wrap:wrap" }, p.actions.map((a) => h("span", { class: "chip" }, `browser_${a}`)), p.hooks.map((k) => h("span", { class: "chip" }, `hook: ${k}`)))))
            : h("p", { class: "muted", style: "margin:0" }, "No plugins loaded. Drop a .mjs file in ~/.browserdock/plugins or pass --plugin <path> to add tools."),
          h("details", null, h("summary", { class: "muted", style: "cursor:pointer" }, "All tools"),
            h("table", { class: "table", style: "margin-top:8px" }, h("tbody", null, info.actions.map((a) =>
              h("tr", null, h("td", { class: "mono", style: "white-space:nowrap" }, `browser_${a.name}`), h("td", { class: "muted" }, a.description), h("td", { class: "faint mono" }, a.source)))))))),
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "Support browserdock")),
        h("div", { class: "box-body support-box" },
          h("p", null, "browserdock is free and open source, built by one person. If it saves you a cloud bill or a weekend, a coffee keeps it going."),
          h("a", { class: "btn primary", href: SUPPORT_URL, target: "_blank", rel: "noopener" }, h("img", { src: "/buymeacoffee.svg", alt: "", width: 16, height: 16 }), "Buy me a coffee"),
          h("a", { class: "btn", href: "https://github.com/browserdock/browserdock", target: "_blank", rel: "noopener" }, "Star on GitHub"))),
      h("section", { class: "box" }, h("div", { class: "box-head" }, h("h3", null, "System")),
        h("div", { class: "box-body" }, h("dl", { class: "kv" },
          h("dt", null, "Version"), h("dd", null, info.version),
          h("dt", null, "Docker"), h("dd", null, info.docker ? `running (${info.docker}), container sessions available` : "not running, container sessions unavailable"),
          h("dt", null, "Default"), h("dd", null, info.defaultIsolation === "container" ? "new sessions run in containers" : "new sessions run on this computer"),
          h("dt", null, "Signed in"), h("dd", null, `${state.me.name} (${state.me.role})`)))),
    ));
  fill(main, page);

  const loadTokens = run(async () => {
    if (!isAdmin()) return;
    const tokens = await api("GET", "/api/tokens");
    const name = h("input", { class: "input", placeholder: "e.g. ci-agent or Priya", required: true });
    const role = h("select", { class: "select" }, [["operator", "Operator: drive browsers"], ["viewer", "Viewer: watch only"], ["admin", "Admin: everything"]].map(([v, l]) => h("option", { value: v }, l)));
    const secret = h("div");
    fill(tokensBox,
      h("div", { class: "eyebrow", style: "margin-bottom:8px" }, "Access tokens"),
      tokens.length ? h("table", { class: "table" }, h("tbody", null, tokens.map((t) => h("tr", null,
        h("td", null, t.name), h("td", null, h("span", { class: "chip" }, t.role)),
        h("td", { class: "muted" }, t.lastUsedAt ? `used ${fmtAgo(t.lastUsedAt)}` : "never used"),
        h("td", { class: "r" }, h("button", { class: "btn sm danger", onclick: run(async () => { if (confirm(`Revoke "${t.name}"? Anything using it loses access.`)) { await api("DELETE", `/api/tokens/${t.id}`); loadTokens(); } }) }, "Revoke")))))) : h("p", { class: "muted" }, "No tokens yet."),
      h("form", { class: "inline-form", style: "margin-top:12px", onsubmit: run(async (e) => {
        e.preventDefault();
        const created = await api("POST", "/api/tokens", { name: name.value, role: role.value });
        await loadTokens();
        tokensBox.append(h("div", { class: "secret", style: "margin-top:10px" }, h("code", null, created.token), h("button", { type: "button", class: "btn ghost icon sm", "aria-label": "Copy token", onclick: () => copy(created.token) }, icon("copy", 14))),
          h("small", { class: "faint" }, "Copy it now. It won't be shown again."));
      }) }, h("label", { class: "field" }, h("span", null, "Name"), name), h("label", { class: "field" }, h("span", null, "Role"), role), h("button", { class: "btn primary", type: "submit" }, "Create token")),
      secret);
  });
  const loadShares = run(async () => {
    if (!canAct()) return;
    const shares = await api("GET", "/api/shares");
    fill(sharesBox,
      h("div", { class: "eyebrow", style: "margin-bottom:8px" }, "Share links"),
      shares.length ? h("table", { class: "table" }, h("tbody", null, shares.map((s) => h("tr", null,
        h("td", { class: "mono" }, s.sessionId), h("td", null, h("span", { class: "chip" }, s.control ? "can control" : "can watch")),
        h("td", { class: "muted" }, s.expiresAt ? `expires ${new Date(s.expiresAt).toLocaleString()}` : "never expires"),
        h("td", { class: "r" }, h("button", { class: "btn sm danger", onclick: run(async () => { await api("DELETE", `/api/shares/${s.id}`); loadShares(); }) }, "Revoke")))))) :
        h("p", { class: "muted", style: "margin:0" }, "No active links. Use Share on a live session to create one."));
  });
  const drawExtensions = () => {
    const list = info.extensions || [];
    const fileInput = h("input", { type: "file", accept: ".zip", hidden: true, onchange: run(async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const form = new FormData();
      form.append("file", file, file.name);
      const res = await fetch("/v1/extensions", { method: "POST", body: form, credentials: "same-origin" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || json.message || `HTTP ${res.status}`);
      state.info = await api("GET", "/api/info");
      Object.assign(info, state.info);
      toast(`Uploaded ${file.name}`);
      drawExtensions();
    }) });
    fill(extBox,
      list.length ? h("table", { class: "table" }, h("tbody", null, list.map((x) => h("tr", null,
        h("td", null, h("b", null, x.name || x.fileName), x.version ? h("span", { class: "faint mono" }, ` ${x.version}`) : null),
        h("td", { class: "mono faint" }, x.id),
        h("td", { class: "r" }, canAct() ? h("button", { class: "btn sm danger", onclick: run(async () => {
          if (!confirm(`Delete extension ${x.name || x.fileName}?`)) return;
          await api("DELETE", `/v1/extensions/${x.id}`);
          info.extensions = info.extensions.filter((e) => e.id !== x.id);
          drawExtensions();
        }) }, "Delete") : null))))) : h("p", { class: "muted", style: "margin:0" }, "Upload a zipped unpacked Chrome extension, then pick it when starting a session."),
      canAct() ? h("div", null, fileInput, h("button", { class: "btn", onclick: () => fileInput.click() }, icon("plus", 14), "Upload extension (.zip)")) : null);
  };
  if (!state.me.sessionId) drawExtensions();
  loadTokens();
  loadShares();
  return {};
}

/* ---------- login ---------- */
function loginView(message) {
  const input = h("input", { class: "input mono", type: "password", placeholder: "bd_…", autocomplete: "current-password", required: true });
  const err = h("p", { style: "color:var(--bad);margin:0;font-size:12.5px" }, message || "");
  fill($("#app"), h("div", { class: "login" }, h("form", { class: "card", onsubmit: async (e) => {
    e.preventDefault();
    try { await api("POST", "/api/login", { token: input.value.trim() }); location.reload(); } catch (error) { err.textContent = error.message; }
  } },
    h("div", { class: "brand", style: "padding:0" }, h("img", { src: "/glyph.svg", alt: "" }), h("b", null, "browserdock")),
    h("div", null, h("h1", null, "Sign in"), h("p", null, "Paste the access token you were given. Admins create tokens with browserdock token create.")),
    h("label", { class: "field" }, h("span", null, "Access token"), input), err,
    h("button", { class: "btn primary", type: "submit" }, "Sign in"))));
  input.focus();
}

/* ---------- boot ---------- */
async function boot() {
  try {
    state.me = await api("GET", "/api/me");
  } catch (err) {
    if (err.status === 401) return loginView();
    fill($("#app"), h("div", { class: "login" }, h("div", { class: "card" }, h("h1", null, "Can't reach browserdock"), h("p", null, err.message))));
    return;
  }
  state.info = await api("GET", "/api/info");
  renderShell();
  connect();
  render();
  window.addEventListener("hashchange", render);
}
boot();
