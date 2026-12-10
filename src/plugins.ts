import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { z } from "zod";
import { registerAction, type ActionResult } from "./actions.js";
import { registerHooks, type Hooks } from "./hooks.js";
import type { Session } from "./session.js";
import { PLUGINS_DIR } from "./paths.js";
import { log } from "./log.js";

export type PluginAction = {
  description: string;
  schema?: z.ZodRawShape | ((zod: typeof z) => z.ZodRawShape);
  readOnly?: boolean;
  handler: (session: Session, args: any) => Promise<ActionResult | string>;
};

export type Plugin = {
  name: string;
  version?: string;
  description?: string;
  actions?: Record<string, PluginAction>;
  hooks?: Hooks;
  setup?: (api: { z: typeof z; log: (msg: string) => void }) => void | Promise<void>;
};

export type LoadedPlugin = { name: string; version?: string; description?: string; source: string; actions: string[]; hooks: string[] };

export const loadedPlugins: LoadedPlugin[] = [];

export function definePlugin(plugin: Plugin) {
  return plugin;
}

function resolveSpec(spec: string): string {
  if (spec.startsWith(".") || path.isAbsolute(spec) || spec.startsWith("~")) {
    const resolved = path.resolve(spec.replace(/^~(?=$|\/)/, process.env.HOME ?? ""));
    if (!fs.existsSync(resolved)) throw new Error(`Plugin file not found: ${resolved}`);
    return pathToFileURL(resolved).href;
  }
  const require = createRequire(path.join(process.cwd(), "noop.js"));
  return pathToFileURL(require.resolve(spec)).href;
}

export async function loadPlugin(spec: string) {
  const mod = await import(resolveSpec(spec));
  const plugin: Plugin = mod.default ?? mod.plugin ?? mod;
  if (!plugin || typeof plugin.name !== "string") throw new Error(`${spec} does not export a plugin (expected { name, actions?, hooks? })`);
  const pluginLog = (msg: string) => log.info(`[${plugin.name}] ${msg}`);
  await plugin.setup?.({ z, log: pluginLog });
  const actions: string[] = [];
  for (const [name, action] of Object.entries(plugin.actions ?? {})) {
    const schema = typeof action.schema === "function" ? action.schema(z) : (action.schema ?? {});
    registerAction(
      name,
      {
        description: action.description,
        schema,
        readOnly: action.readOnly,
        async handler(session, args) {
          const result = await action.handler(session, args);
          return typeof result === "string" ? { text: result } : result;
        },
      },
      `plugin ${plugin.name}`,
    );
    actions.push(name);
  }
  if (plugin.hooks) registerHooks(plugin.name, plugin.hooks);
  loadedPlugins.push({
    name: plugin.name,
    version: plugin.version,
    description: plugin.description,
    source: spec,
    actions,
    hooks: Object.keys(plugin.hooks ?? {}),
  });
  log.info(`plugin ${plugin.name} loaded${actions.length ? ` (${actions.join(", ")})` : ""}`);
}

export async function loadPlugins(specs: string[]) {
  const all = [...specs];
  try {
    for (const file of fs.readdirSync(PLUGINS_DIR)) {
      if (/\.(m?js)$/.test(file)) all.push(path.join(PLUGINS_DIR, file));
    }
  } catch {}
  for (const spec of [...new Set(all)]) {
    try {
      await loadPlugin(spec);
    } catch (err) {
      log.error(`plugin ${spec} failed to load: ${(err as Error).message}`);
    }
  }
}
