# Plugins

A plugin is an ES module that adds tools and hooks. Its tools appear in MCP as `browser_<name>`, in the REST API as `POST /api/sessions/:id/<name>`, and in the CLI as `browserdock run <name>`.

```js
// ~/.browserdock/plugins/title-case.mjs
export default {
  name: "title-case",
  actions: {
    shout_title: {
      description: "Return the page title in upper case.",
      schema: (z) => ({ suffix: z.string().optional() }),
      async handler(session, args) {
        return (await session.page.title()).toUpperCase() + (args.suffix ?? "");
      },
    },
  },
  hooks: {
    beforeAction({ session, action, args }) {
      if (action === "navigate" && String(args.url).includes("internal.example")) {
        throw new Error("Agents may not open internal sites");
      }
    },
    afterAction({ session, action, ms, error }) {},
    sessionCreated(session) {},
    sessionClosed(session) {},
  },
};
```

Load plugins by dropping a `.mjs` file in `~/.browserdock/plugins/`, passing `--plugin ./path.mjs` (repeatable), or listing paths or package names under `"plugins"` in `~/.browserdock/config.json`.

Handlers receive the session with `session.page` and `session.context` (Playwright objects). A `beforeAction` hook that throws blocks the action, so hooks can enforce policy.

[examples/plugins/cookie-banners.mjs](../examples/plugins/cookie-banners.mjs) is a complete plugin: a `browser_dismiss_cookies` tool, optional auto-dismiss after every navigation, and a policy hook.
