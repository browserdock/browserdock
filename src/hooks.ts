import type { ActionResult } from "./actions.js";
import type { Session } from "./session.js";

export type Hooks = {
  sessionCreated?(session: Session): void | Promise<void>;
  sessionClosed?(session: Session): void | Promise<void>;
  beforeAction?(event: { session: Session; action: string; args: Record<string, unknown> }): void | Promise<void>;
  afterAction?(event: {
    session: Session;
    action: string;
    args: Record<string, unknown>;
    result?: ActionResult;
    error?: string;
    ms: number;
  }): void | Promise<void>;
};

const registered: { source: string; hooks: Hooks }[] = [];

export function registerHooks(source: string, hooks: Hooks) {
  registered.push({ source, hooks });
}

export async function runHook<K extends keyof Hooks>(name: K, arg: Parameters<NonNullable<Hooks[K]>>[0], strict = false) {
  for (const { source, hooks } of registered) {
    const fn = hooks[name] as ((a: typeof arg) => unknown) | undefined;
    if (!fn) continue;
    try {
      await fn(arg);
    } catch (err) {
      if (strict) throw err;
      process.stderr.write(`plugin ${source} ${name} hook failed: ${(err as Error).message}\n`);
    }
  }
}
