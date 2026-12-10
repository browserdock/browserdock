import fs from "node:fs";
import { chromium } from "playwright-core";

export type BrowserTarget = { executablePath?: string; channel?: string; label: string; branded: boolean };

const CHROME_PATHS: Record<string, string[]> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ],
  win32: [
    `${process.env["PROGRAMFILES"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["PROGRAMFILES(X86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["LOCALAPPDATA"]}\\Google\\Chrome\\Application\\chrome.exe`,
  ],
};

const isBranded = (p: string) => /Google Chrome|Microsoft Edge|Brave|google-chrome|chrome\.exe/i.test(p) && !/chromium|ms-playwright/i.test(p);

export function resolveBrowser(opts: { needExtensions?: boolean } = {}): BrowserTarget {
  const override = process.env.BROWSERDOCK_EXECUTABLE;
  if (override) {
    if (!fs.existsSync(override)) throw new Error(`BROWSERDOCK_EXECUTABLE does not exist: ${override}`);
    return { executablePath: override, label: override, branded: isBranded(override) };
  }
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) return { executablePath: bundled, label: "Playwright Chromium", branded: false };
  } catch {}
  for (const candidate of CHROME_PATHS[process.platform] ?? []) {
    if (!candidate || !fs.existsSync(candidate)) continue;
    if (opts.needExtensions && isBranded(candidate)) continue;
    return { executablePath: candidate, label: candidate, branded: isBranded(candidate) };
  }
  if (opts.needExtensions) {
    throw new Error(
      "Extensions need Chromium: branded Chrome no longer loads unpacked extensions. Run `npx browserdock install` to download Chromium.",
    );
  }
  throw new Error(
    "No Chromium-based browser found. Run `npx browserdock install` to download Chromium, or set BROWSERDOCK_EXECUTABLE.",
  );
}
