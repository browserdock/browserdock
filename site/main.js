(() => {
  // copy buttons
  for (const button of document.querySelectorAll("[data-copy]")) {
    const label = button.querySelector(".copy-state");
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        button.classList.add("copied");
        label.textContent = "Copied";
        setTimeout(() => { button.classList.remove("copied"); label.textContent = "Copy"; }, 1600);
      } catch {
        label.textContent = "Select it";
      }
    });
  }

  // nav border once the page scrolls
  const nav = document.querySelector(".nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 8);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // monitor wall: a scripted agent run, the way the app shows it
  const wall = document.getElementById("wall");
  if (!wall) return;
  const tiles = [...wall.querySelectorAll(".tile")];
  const log = document.getElementById("log");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const q = (t, sel) => tiles[t].querySelector(sel);

  const steps = [
    { t: 1, who: "research", act: "navigate", arg: "en.wikipedia.org/wiki/Main_Page", ms: "412 ms", url: "en.wikipedia.org/wiki/Main_Page" },
    { t: 1, who: "research", act: "type", arg: '#search "Web browser" ⏎', ms: "236 ms", target: ".search", typed: "Web browser" },
    { t: 0, who: "checkout-test", act: "click", arg: 'role=button[name="Pay now"]', ms: "88 ms", target: ".pill", press: true },
    { t: 2, who: "lead-scrape", act: "extract", arg: "links · 30 items", ms: "57 ms", target: ".li:nth-child(3)", scan: true },
    { t: 3, who: "login-flow", act: "type", arg: '#email "ops@acme.dev"', ms: "121 ms", target: ".field" },
    { t: 3, who: "login-flow", act: "solve_captcha", arg: "recaptcha · capsolver", ms: "5.1 s", target: ".captcha", captcha: true },
    { t: 1, who: "research", act: "markdown", arg: "main content · 4,812 chars", ms: "64 ms", target: ".w95", url: "en.wikipedia.org/wiki/Web_browser" },
    { t: 0, who: "checkout-test", act: "wait", arg: 'text="Order confirmed"', ms: "1.4 s", target: ".w70" },
  ];

  function addLog(step) {
    const li = document.createElement("li");
    li.innerHTML = `<span class="ms"></span><b></b> <span class="who"></span><span class="arg"></span>`;
    li.querySelector(".ms").textContent = step.ms;
    li.querySelector("b").textContent = step.act;
    li.querySelector(".who").textContent = `· ${step.who}`;
    li.querySelector(".arg").textContent = step.arg;
    log.prepend(li);
    while (log.children.length > 8) log.lastElementChild.remove();
  }

  function moveCursor(t, sel) {
    const screen = q(t, ".screen");
    const cursor = q(t, ".cursor");
    const el = sel && screen.querySelector(sel);
    if (!el) return;
    const s = screen.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const x = r.left - s.left + Math.min(r.width * 0.6, 60) - s.width / 2;
    const y = r.top - s.top + r.height / 2 - s.height * 0.6;
    cursor.style.setProperty("--x", `${x}px`);
    cursor.style.setProperty("--y", `${y}px`);
  }

  function click(t) {
    const cursor = q(t, ".cursor");
    cursor.classList.remove("click");
    void cursor.offsetWidth;
    cursor.classList.add("click");
  }

  function typeInto(el, text, done) {
    el.textContent = "";
    let i = 0;
    const tick = () => {
      el.textContent = text.slice(0, ++i);
      if (i < text.length) setTimeout(tick, 55);
      else done && done();
    };
    tick();
  }

  let i = 0;
  let timer = null;
  function run() {
    const step = steps[i % steps.length];
    const prev = steps[(i - 1 + steps.length) % steps.length];
    i++;
    tiles.forEach((tile, n) => tile.classList.toggle("on", n === step.t));
    if (step.url) q(step.t, ".url").textContent = step.url;
    if (i <= steps.length && step.t === 3 && step.captcha) q(3, ".captcha").classList.remove("done");
    moveCursor(step.t, step.target);
    const tile = tiles[step.t];
    tile.classList.add("pulse");
    setTimeout(() => tile.classList.remove("pulse"), 250);
    setTimeout(() => {
      if (step.target) click(step.t);
      if (step.press) {
        const pill = q(step.t, ".pill");
        pill.classList.add("press");
        setTimeout(() => pill.classList.remove("press"), 160);
      }
      if (step.typed) typeInto(q(step.t, ".typed"), step.typed);
      if (step.scan) {
        const items = [...tiles[step.t].querySelectorAll(".li")];
        items.forEach((li, n) => setTimeout(() => li.classList.add("hit"), n * 90));
        setTimeout(() => items.forEach((li) => li.classList.remove("hit")), items.length * 90 + 600);
      }
      if (step.captcha) {
        const box = q(step.t, ".captcha");
        box.classList.remove("done");
        setTimeout(() => box.classList.add("done"), 900);
      }
      addLog(step);
    }, 650);
    if (prev.t !== step.t) q(prev.t, ".cursor").classList.remove("click");
  }

  if (reduce) {
    for (const step of steps.slice(0, 6)) addLog(step);
    tiles[1].classList.add("on");
    q(1, ".typed").textContent = "Web browser";
    q(3, ".captcha").classList.add("done");
    return;
  }

  const start = () => { if (!timer) { run(); timer = setInterval(run, 2300); } };
  const stop = () => { clearInterval(timer); timer = null; };
  const io = new IntersectionObserver(([entry]) => (entry.isIntersecting && !document.hidden ? start() : stop()));
  io.observe(wall);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : wall.getBoundingClientRect().top < innerHeight && start()));
})();
