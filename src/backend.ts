import type { ActionName, ActionResult } from "./actions.js";
import { webFetch, webSearch, type FetchParams, type FetchResult, type SearchParams, type SearchResult } from "./web.js";
import type { SessionInfo, SessionManager, SessionOptions, ActionLogEntry } from "./session.js";

export interface Backend {
  readonly viewerUrl: string;
  createSession(opts: SessionOptions): Promise<SessionInfo>;
  ensureSession(id: string, opts?: SessionOptions): Promise<SessionInfo>;
  listSessions(): Promise<SessionInfo[]>;
  closeSession(id: string): Promise<void>;
  listProfiles(): Promise<{ name: string; inUse: string | null; size: number; modifiedAt: string }[]>;
  logs(id: string): Promise<ActionLogEntry[]>;
  run(id: string, action: ActionName, args: Record<string, unknown>): Promise<ActionResult>;
  fetch(params: FetchParams): Promise<FetchResult>;
  search(params: SearchParams): Promise<SearchResult>;
}

export class LocalBackend implements Backend {
  constructor(
    readonly manager: SessionManager,
    readonly viewerUrl: string,
  ) {}

  async createSession(opts: SessionOptions) {
    return (await this.manager.create(opts)).info();
  }

  async ensureSession(id: string, opts: SessionOptions = {}) {
    return (await this.manager.getOrCreate(id, opts)).info();
  }

  listSessions() {
    return this.manager.list();
  }

  closeSession(id: string) {
    return this.manager.close(id);
  }

  async listProfiles() {
    return this.manager.listProfiles();
  }

  async logs(id: string) {
    return this.manager.get(id).logs;
  }

  async run(id: string, action: ActionName, args: Record<string, unknown>) {
    return this.manager.get(id).run(action, args);
  }

  fetch(params: FetchParams) {
    return webFetch(params);
  }

  search(params: SearchParams) {
    return webSearch(params);
  }
}

export class RemoteBackend implements Backend {
  readonly viewerUrl: string;

  constructor(
    readonly base: string,
    private readonly token?: string,
  ) {
    this.base = base.replace(/\/+$/, "");
    this.viewerUrl = `${this.base}/`;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.base}${path}`, {
        method,
        headers: {
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new Error(`browserdock server is not reachable at ${this.base}. Start it with \`npx browserdock serve\`.`);
    }
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    if (res.status === 401) throw new Error(`Unauthorized: pass a valid token with --token or BROWSERDOCK_TOKEN`);
    if (!res.ok) throw new Error(json?.error ?? json?.message ?? `HTTP ${res.status}`);
    return json as T;
  }

  createSession(opts: SessionOptions) {
    return this.request<SessionInfo>("POST", "/api/sessions", opts);
  }

  ensureSession(id: string, opts: SessionOptions = {}) {
    return this.request<SessionInfo>("PUT", `/api/sessions/${encodeURIComponent(id)}`, opts);
  }

  listSessions() {
    return this.request<SessionInfo[]>("GET", "/api/sessions");
  }

  async closeSession(id: string) {
    await this.request("DELETE", `/api/sessions/${encodeURIComponent(id)}`);
  }

  listProfiles() {
    return this.request<{ name: string; inUse: string | null; size: number; modifiedAt: string }[]>("GET", "/api/profiles");
  }

  raw<T>(method: string, path: string, body?: unknown) {
    return this.request<T>(method, path, body);
  }

  logs(id: string) {
    return this.request<ActionLogEntry[]>("GET", `/api/sessions/${encodeURIComponent(id)}/logs`);
  }

  run(id: string, action: ActionName, args: Record<string, unknown>) {
    return this.request<ActionResult>("POST", `/api/sessions/${encodeURIComponent(id)}/${action}`, args);
  }

  fetch(params: FetchParams) {
    return this.request<FetchResult>("POST", "/v1/fetch", params);
  }

  search(params: SearchParams) {
    return this.request<SearchResult>("POST", "/v1/search", params);
  }
}

export async function probe(base: string): Promise<boolean> {
  try {
    const res = await fetch(`${base.replace(/\/+$/, "")}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return false;
    const body = (await res.json()) as { name?: string };
    return body.name === "browserdock";
  } catch {
    return false;
  }
}
