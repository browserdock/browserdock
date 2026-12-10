// Example browserdock plugin: adds a `browser_dismiss_cookies` tool that clicks
// "accept" on common cookie banners, and can do it automatically after every
// navigation. It also shows a policy hook that blocks a domain.
//
//   npx browserdock serve --plugin ./examples/plugins/cookie-banners.mjs
//   or copy this file into ~/.browserdock/plugins/

const BUTTONS = [
  "#onetrust-accept-btn-handler",
  "#L2AGLb",
  "button[aria-label='Accept all']",
  "[data-testid='uc-accept-all-button']",
  ".fc-cta-consent",
  "#didomi-notice-agree-button",
  ".cc-allow",
  ".cky-btn-accept",
];
const LABELS = /^(accept( all)?( cookies)?|allow( all)?( cookies)?|agree|i agree|got it|ok)$/i;

async function dismiss(page) {
  for (const selector of BUTTONS) {
    const button = page.locator(selector).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click({ timeout: 2000 }).catch(() => {});
      return selector;
    }
  }
  const byText = page.getByRole("button", { name: LABELS }).first();
  if (await byText.isVisible().catch(() => false)) {
    await byText.click({ timeout: 2000 }).catch(() => {});
    return "button by label";
  }
  return null;
}

export default {
  name: "cookie-banners",
  version: "1.0.0",
  description: "Dismiss cookie consent banners, on demand or after every navigation (BROWSERDOCK_AUTO_COOKIES=1).",

  actions: {
    dismiss_cookies: {
      description: "Click 'accept' on the cookie consent banner of the current page, if there is one.",
      schema: () => ({}),
      async handler(session) {
        const hit = await dismiss(session.page);
        return hit ? `Dismissed the cookie banner (${hit}).` : "No cookie banner found.";
      },
    },
  },

  hooks: {
    beforeAction({ action, args }) {
      const blocked = process.env.BROWSERDOCK_BLOCKED_HOST;
      if (blocked && action === "navigate" && String(args.url).includes(blocked)) {
        throw new Error(`Navigation to ${blocked} is blocked by policy`);
      }
    },
    async afterAction({ session, action, error }) {
      if (!error && action === "navigate" && process.env.BROWSERDOCK_AUTO_COOKIES === "1") await dismiss(session.page);
    },
  },
};
