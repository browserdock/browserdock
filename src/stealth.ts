import { execFileSync } from "node:child_process";

export type StealthOS = "mac" | "windows" | "linux";

const PLATFORM: Record<StealthOS, { ua: string; navigator: string; webglVendor: string; webglRenderer: string }> = {
  mac: {
    ua: "Macintosh; Intel Mac OS X 10_15_7",
    navigator: "MacIntel",
    webglVendor: "Google Inc. (Apple)",
    webglRenderer: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)",
  },
  windows: {
    ua: "Windows NT 10.0; Win64; x64",
    navigator: "Win32",
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00003EA0) Direct3D11 vs_5_0 ps_5_0, D3D11)",
  },
  linux: {
    ua: "X11; Linux x86_64",
    navigator: "Linux x86_64",
    webglVendor: "Google Inc. (Intel)",
    webglRenderer: "ANGLE (Intel, Mesa Intel(R) UHD Graphics 620 (KBL GT2), OpenGL 4.6)",
  },
};

export function hostOS(): StealthOS {
  return process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";
}

const versionCache = new Map<string, number>();

export function chromeMajorVersion(executable: string): number | null {
  if (versionCache.has(executable)) return versionCache.get(executable)!;
  try {
    const out = execFileSync(executable, ["--version"], { timeout: 5000 }).toString();
    const major = Number(out.match(/(\d+)\.\d+\.\d+/)?.[1]);
    if (major) {
      versionCache.set(executable, major);
      return major;
    }
  } catch {}
  return null;
}

export function stealthUserAgent(major: number, os: StealthOS) {
  return `Mozilla/5.0 (${PLATFORM[os].ua}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

export const STEALTH_ARGS = ["--disable-blink-features=AutomationControlled"];

export function stealthScript(opts: { os: StealthOS; languages: string[] }) {
  const p = PLATFORM[opts.os];
  const config = {
    platform: p.navigator,
    vendor: p.webglVendor,
    renderer: p.webglRenderer,
    languages: opts.languages,
    hardwareConcurrency: 8,
    deviceMemory: 8,
  };
  return `(() => {
  const opts = ${JSON.stringify(config)};
  if (window.__bdStealth) return;
  Object.defineProperty(window, "__bdStealth", { value: true, enumerable: false });
  const nativeToString = Function.prototype.toString;
  const masked = new WeakMap();
  const mask = (fn, name) => { masked.set(fn, "function " + name + "() { [native code] }"); return fn; };
  const toString = new Proxy(nativeToString, {
    apply(target, self, args) { return masked.has(self) ? masked.get(self) : Reflect.apply(target, self, args); },
  });
  masked.set(toString, "function toString() { [native code] }");
  Function.prototype.toString = toString;
  const getter = (obj, prop, value) => {
    try {
      Object.defineProperty(obj, prop, { get: mask(function () { return value; }, "get " + prop), configurable: true, enumerable: true });
    } catch {}
  };

  getter(Navigator.prototype, "webdriver", false);
  getter(Navigator.prototype, "languages", Object.freeze([...opts.languages]));
  getter(Navigator.prototype, "platform", opts.platform);
  if (!navigator.hardwareConcurrency || navigator.hardwareConcurrency < 4) getter(Navigator.prototype, "hardwareConcurrency", opts.hardwareConcurrency);
  if (!("deviceMemory" in navigator) || navigator.deviceMemory < 4) getter(Navigator.prototype, "deviceMemory", opts.deviceMemory);

  if (navigator.userAgentData && navigator.userAgentData.brands.some((b) => /Headless/i.test(b.brand))) {
    const brands = navigator.userAgentData.brands.map((b) => ({ brand: b.brand.replace(/HeadlessChrome/i, "Google Chrome"), version: b.version }));
    getter(Object.getPrototypeOf(navigator.userAgentData), "brands", Object.freeze(brands));
  }

  if (!window.chrome) Object.defineProperty(window, "chrome", { value: {}, writable: true, configurable: true });
  if (!window.chrome.runtime) {
    window.chrome.runtime = {
      OnInstalledReason: { CHROME_UPDATE: "chrome_update", INSTALL: "install", SHARED_MODULE_UPDATE: "shared_module_update", UPDATE: "update" },
      PlatformOs: { ANDROID: "android", CROS: "cros", LINUX: "linux", MAC: "mac", OPENBSD: "openbsd", WIN: "win" },
      connect: mask(function connect() { throw new TypeError("Error in invocation of runtime.connect"); }, "connect"),
      sendMessage: mask(function sendMessage() { throw new TypeError("Error in invocation of runtime.sendMessage"); }, "sendMessage"),
    };
  }
  if (!window.chrome.loadTimes) {
    const start = performance.timeOrigin / 1000;
    window.chrome.loadTimes = mask(function loadTimes() {
      return { requestTime: start, startLoadTime: start, commitLoadTime: start + 0.05, finishDocumentLoadTime: start + 0.2, finishLoadTime: start + 0.3,
        firstPaintTime: start + 0.1, firstPaintAfterLoadTime: 0, navigationType: "Other", wasFetchedViaSpdy: true, wasNpnNegotiated: true,
        npnNegotiatedProtocol: "h2", wasAlternateProtocolAvailable: false, connectionInfo: "h2" };
    }, "loadTimes");
  }
  if (!window.chrome.csi) {
    window.chrome.csi = mask(function csi() { return { startE: Math.round(performance.timeOrigin), onloadT: Math.round(performance.timeOrigin + 300), pageT: performance.now(), tran: 15 }; }, "csi");
  }

  if (window.Permissions && Permissions.prototype.query) {
    const originalQuery = Permissions.prototype.query;
    Permissions.prototype.query = mask(function query(params) {
      if (params && params.name === "notifications") {
        const state = Notification.permission === "default" ? "prompt" : Notification.permission;
        return Promise.resolve(Object.setPrototypeOf({ state, onchange: null }, PermissionStatus.prototype));
      }
      return originalQuery.call(this, params);
    }, "query");
  }

  for (const Ctx of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!Ctx) continue;
    const original = Ctx.prototype.getParameter;
    Ctx.prototype.getParameter = mask(function getParameter(param) {
      const value = original.call(this, param);
      if ((param === 37445 || param === 37446) && /SwiftShader|llvmpipe|Google Inc\\.$/i.test(String(value))) {
        return param === 37445 ? opts.vendor : opts.renderer;
      }
      return value;
    }, "getParameter");
  }

  if (window.outerWidth === 0 || window.outerHeight === 0) {
    getter(window, "outerWidth", window.innerWidth);
    getter(window, "outerHeight", window.innerHeight + 85);
  }
  if (navigator.plugins && navigator.plugins.length === 0) {
    const fake = [{ name: "PDF Viewer", filename: "internal-pdf-viewer", description: "Portable Document Format" }];
    getter(Navigator.prototype, "plugins", Object.freeze(fake));
  }
})();`;
}
