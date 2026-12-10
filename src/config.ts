import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CONFIG_FILE } from "./paths.js";

export type Role = "admin" | "operator" | "viewer";
export const ROLES: Role[] = ["admin", "operator", "viewer"];

export type TokenRecord = { id: string; name: string; role: Role; hash: string; createdAt: string; lastUsedAt?: string };
export type ShareRecord = {
  id: string;
  sessionId: string;
  control: boolean;
  hash: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string | null;
};
export type Config = { tokens: TokenRecord[]; shares: ShareRecord[]; plugins: string[] };

const hash = (raw: string) => crypto.createHash("sha256").update(raw).digest("hex");
const secret = (prefix: string) => `${prefix}_${crypto.randomBytes(24).toString("base64url")}`;

export class ConfigStore {
  private data: Config;

  constructor(readonly file = CONFIG_FILE) {
    this.data = this.read();
  }

  private read(): Config {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return { tokens: parsed.tokens ?? [], shares: parsed.shares ?? [], plugins: parsed.plugins ?? [] };
    } catch {
      return { tokens: [], shares: [], plugins: [] };
    }
  }

  private write() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2) + "\n", { mode: 0o600 });
  }

  reload() {
    this.data = this.read();
  }

  get plugins() {
    return this.data.plugins;
  }

  listTokens() {
    return this.data.tokens.map(({ hash: _hash, ...rest }) => rest);
  }

  createToken(name: string, role: Role) {
    if (!ROLES.includes(role)) throw new Error(`Role must be one of ${ROLES.join(", ")}`);
    const raw = secret("bd");
    const record: TokenRecord = {
      id: crypto.randomBytes(4).toString("hex"),
      name: name.trim() || "token",
      role,
      hash: hash(raw),
      createdAt: new Date().toISOString(),
    };
    this.data.tokens.push(record);
    this.write();
    const { hash: _hash, ...rest } = record;
    return { ...rest, token: raw };
  }

  ensureToken(name: string, role: Role, raw: string) {
    if (raw.length < 16) throw new Error("Preset tokens must be at least 16 characters");
    const h = hash(raw);
    if (this.data.tokens.some((t) => t.hash === h)) return false;
    this.data.tokens.push({ id: crypto.randomBytes(4).toString("hex"), name, role, hash: h, createdAt: new Date().toISOString() });
    this.write();
    return true;
  }

  revokeToken(id: string) {
    const before = this.data.tokens.length;
    this.data.tokens = this.data.tokens.filter((t) => t.id !== id);
    if (this.data.tokens.length === before) throw new Error(`No token "${id}"`);
    this.write();
  }

  verifyToken(raw: string): TokenRecord | null {
    const h = hash(raw);
    const record = this.data.tokens.find((t) => t.hash === h) ?? null;
    if (record) {
      const now = Date.now();
      if (!record.lastUsedAt || now - Date.parse(record.lastUsedAt) > 60_000) {
        record.lastUsedAt = new Date(now).toISOString();
        this.write();
      }
    }
    return record;
  }

  listShares() {
    this.pruneShares();
    return this.data.shares.map(({ hash: _hash, ...rest }) => rest);
  }

  createShare(sessionId: string, control: boolean, createdBy: string, ttlHours: number | null) {
    const raw = secret("bds");
    const record: ShareRecord = {
      id: crypto.randomBytes(4).toString("hex"),
      sessionId,
      control,
      hash: hash(raw),
      createdBy,
      createdAt: new Date().toISOString(),
      expiresAt: ttlHours ? new Date(Date.now() + ttlHours * 3_600_000).toISOString() : null,
    };
    this.data.shares.push(record);
    this.write();
    const { hash: _hash, ...rest } = record;
    return { ...rest, token: raw };
  }

  revokeShare(id: string) {
    const before = this.data.shares.length;
    this.data.shares = this.data.shares.filter((s) => s.id !== id);
    if (this.data.shares.length === before) throw new Error(`No share "${id}"`);
    this.write();
  }

  verifyShare(raw: string): ShareRecord | null {
    this.pruneShares();
    const h = hash(raw);
    return this.data.shares.find((s) => s.hash === h) ?? null;
  }

  private pruneShares() {
    const now = Date.now();
    const kept = this.data.shares.filter((s) => !s.expiresAt || Date.parse(s.expiresAt) > now);
    if (kept.length !== this.data.shares.length) {
      this.data.shares = kept;
      this.write();
    }
  }
}
