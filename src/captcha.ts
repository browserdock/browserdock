import type { Page } from "playwright-core";

export type CaptchaProvider = "capsolver" | "2captcha";
export type CaptchaConfig = { provider: CaptchaProvider; apiKey: string; baseUrl: string };

export type DetectedCaptcha =
  | { kind: "recaptcha"; sitekey: string; invisible: boolean }
  | { kind: "hcaptcha"; sitekey: string }
  | { kind: "turnstile"; sitekey: string }
  | { kind: "image"; imageSelector: string; inputSelector: string };

const DEFAULT_URL: Record<CaptchaProvider, string> = {
  capsolver: "https://api.capsolver.com",
  "2captcha": "https://api.2captcha.com",
};

const TASK_TYPES: Record<CaptchaProvider, Record<DetectedCaptcha["kind"], string | null>> = {
  capsolver: {
    recaptcha: "ReCaptchaV2TaskProxyLess",
    hcaptcha: null,
    turnstile: "AntiTurnstileTaskProxyLess",
    image: "ImageToTextTask",
  },
  "2captcha": {
    recaptcha: "RecaptchaV2TaskProxyless",
    hcaptcha: "HCaptchaTaskProxyless",
    turnstile: "TurnstileTaskProxyless",
    image: "ImageToTextTask",
  },
};

export function captchaConfigFromEnv(): CaptchaConfig | null {
  const apiKey = process.env.BROWSERDOCK_CAPTCHA_API_KEY;
  if (!apiKey) return null;
  const provider = (process.env.BROWSERDOCK_CAPTCHA_PROVIDER ?? "capsolver").toLowerCase() as CaptchaProvider;
  if (!DEFAULT_URL[provider]) throw new Error(`BROWSERDOCK_CAPTCHA_PROVIDER must be "capsolver" or "2captcha"`);
  return { provider, apiKey, baseUrl: (process.env.BROWSERDOCK_CAPTCHA_URL ?? DEFAULT_URL[provider]).replace(/\/+$/, "") };
}

export async function detectCaptcha(page: Page, custom?: { imageSelector?: string; inputSelector?: string }): Promise<DetectedCaptcha | null> {
  if (custom?.imageSelector && custom.inputSelector) {
    if ((await page.locator(custom.imageSelector).count()) > 0) {
      return { kind: "image", imageSelector: custom.imageSelector, inputSelector: custom.inputSelector };
    }
  }
  return page.evaluate(() => {
    const keyFromFrame = (pattern: RegExp) => {
      for (const frame of Array.from(document.querySelectorAll("iframe"))) {
        const src = frame.getAttribute("src") ?? "";
        if (!pattern.test(src)) continue;
        try {
          const url = new URL(src, location.href);
          const key = url.searchParams.get("k") ?? url.searchParams.get("sitekey") ?? new URLSearchParams(url.hash.slice(1)).get("sitekey");
          if (key) return key;
        } catch {}
      }
      return null;
    };
    const turnstile = document.querySelector(".cf-turnstile[data-sitekey]")?.getAttribute("data-sitekey");
    if (turnstile) return { kind: "turnstile" as const, sitekey: turnstile };
    const hcaptcha = document.querySelector(".h-captcha[data-sitekey]")?.getAttribute("data-sitekey") ?? keyFromFrame(/hcaptcha\.com/);
    if (hcaptcha) return { kind: "hcaptcha" as const, sitekey: hcaptcha };
    const el = document.querySelector(".g-recaptcha[data-sitekey]");
    const recaptcha = el?.getAttribute("data-sitekey") ?? keyFromFrame(/recaptcha\/(api2|enterprise)\/anchor/);
    if (recaptcha) return { kind: "recaptcha" as const, sitekey: recaptcha, invisible: el?.getAttribute("data-size") === "invisible" };
    return null;
  });
}

async function call(config: CaptchaConfig, path: string, body: Record<string, unknown>) {
  const res = await fetch(`${config.baseUrl}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientKey: config.apiKey, ...body }),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json()) as Record<string, any>;
  if (json.errorId) throw new Error(`${config.provider}: ${json.errorDescription ?? json.errorCode ?? "error"}`);
  return json;
}

export async function solveCaptcha(
  page: Page,
  config: CaptchaConfig,
  captcha: DetectedCaptcha,
  timeoutMs = 120_000,
): Promise<{ kind: string; ms: number }> {
  const started = Date.now();
  const type = TASK_TYPES[config.provider][captcha.kind];
  if (!type) throw new Error(`${config.provider} can't solve ${captcha.kind}. Use the 2captcha provider for it.`);
  const task: Record<string, unknown> = { type };
  if (captcha.kind === "image") {
    const shot = await page.locator(captcha.imageSelector).first().screenshot();
    task.body = shot.toString("base64");
  } else {
    task.websiteURL = page.url();
    task.websiteKey = captcha.sitekey;
    if (captcha.kind === "recaptcha" && captcha.invisible) task.isInvisible = true;
  }
  await page.evaluate(() => console.log("browserbase-solving-started")).catch(() => {});
  const created = await call(config, "/createTask", { task });
  let solution = created.solution as Record<string, any> | undefined;
  while (!solution) {
    if (Date.now() - started > timeoutMs) throw new Error("Captcha solving timed out");
    await new Promise((r) => setTimeout(r, Number(process.env.BROWSERDOCK_CAPTCHA_POLL_MS ?? 3000)));
    const result = await call(config, "/getTaskResult", { taskId: created.taskId });
    if (result.status === "ready") solution = result.solution;
  }
  if (captcha.kind === "image") {
    await page.locator(captcha.inputSelector).first().fill(String(solution.text ?? ""));
  } else {
    const token = String(solution.gRecaptchaResponse ?? solution.token ?? "");
    if (!token) throw new Error(`${config.provider} returned no token`);
    await page.evaluate(
      ({ kind, token }) => {
        const setValue = (selector: string) =>
          document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>(selector).forEach((el) => {
            el.value = token;
            el.innerHTML = token;
          });
        let widget: Element | null = null;
        if (kind === "recaptcha") {
          setValue("textarea[name='g-recaptcha-response'], #g-recaptcha-response");
          widget = document.querySelector(".g-recaptcha[data-callback]");
        } else if (kind === "hcaptcha") {
          setValue("textarea[name='h-captcha-response'], textarea[name='g-recaptcha-response']");
          widget = document.querySelector(".h-captcha[data-callback]");
        } else {
          setValue("input[name='cf-turnstile-response']");
          widget = document.querySelector(".cf-turnstile[data-callback]");
        }
        const callback = widget?.getAttribute("data-callback");
        const fn = callback ? (window as unknown as Record<string, unknown>)[callback] : null;
        if (typeof fn === "function") (fn as (t: string) => void)(token);
      },
      { kind: captcha.kind, token },
    );
  }
  await page.evaluate(() => console.log("browserbase-solving-finished")).catch(() => {});
  return { kind: captcha.kind, ms: Date.now() - started };
}
