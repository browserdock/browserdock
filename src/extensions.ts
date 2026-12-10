import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { EXTENSIONS_DIR, PROFILES_DIR } from "./paths.js";
import { readZip } from "./zip.js";

export type ExtensionRecord = { id: string; fileName: string; name: string | null; version: string | null; createdAt: string; updatedAt: string };

const ID = /^[a-zA-Z0-9-]{8,64}$/;

function findManifestRoot(dir: string, depth = 0): string | null {
  if (fs.existsSync(path.join(dir, "manifest.json"))) return dir;
  if (depth > 2) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && !entry.name.startsWith("__MACOSX")) {
      const found = findManifestRoot(path.join(dir, entry.name), depth + 1);
      if (found) return found;
    }
  }
  return null;
}

export function createExtension(zip: Buffer, fileName: string): ExtensionRecord {
  const id = crypto.randomUUID();
  const dir = path.join(EXTENSIONS_DIR, id);
  const files = readZip(zip);
  try {
    for (const file of files) {
      const target = path.resolve(dir, "files", file.name);
      if (!target.startsWith(path.join(dir, "files") + path.sep)) throw new Error(`Unsafe path in zip: ${file.name}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, file.data);
    }
    const root = findManifestRoot(path.join(dir, "files"));
    if (!root) throw new Error("The zip has no manifest.json, so it isn't a Chrome extension");
    const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
    const now = new Date().toISOString();
    const record: ExtensionRecord = {
      id,
      fileName,
      name: typeof manifest.name === "string" ? manifest.name : null,
      version: typeof manifest.version === "string" ? manifest.version : null,
      createdAt: now,
      updatedAt: now,
    };
    fs.writeFileSync(path.join(dir, "extension.json"), JSON.stringify({ ...record, root: path.relative(dir, root) }, null, 2));
    return record;
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

export function getExtension(id: string): (ExtensionRecord & { path: string }) | null {
  if (!ID.test(id)) return null;
  try {
    const dir = path.join(EXTENSIONS_DIR, id);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "extension.json"), "utf8"));
    const { root, ...record } = meta;
    return { ...record, path: path.join(dir, root) };
  } catch {
    return null;
  }
}

export function listExtensions(): ExtensionRecord[] {
  try {
    return fs
      .readdirSync(EXTENSIONS_DIR)
      .map((id) => getExtension(id))
      .filter((e): e is ExtensionRecord & { path: string } => !!e)
      .map(({ path: _p, ...r }) => r);
  } catch {
    return [];
  }
}

export function deleteExtension(id: string) {
  if (!getExtension(id)) throw new Error(`No extension "${id}"`);
  fs.rmSync(path.join(EXTENSIONS_DIR, id), { recursive: true, force: true });
}

export type ContextRecord = { id: string; name: string | null; createdAt: string; updatedAt: string };

export function createContextRecord(name?: string): ContextRecord {
  const id = crypto.randomUUID();
  const dir = path.join(PROFILES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const now = new Date().toISOString();
  const record = { id, name: name ?? null, createdAt: now, updatedAt: now };
  fs.writeFileSync(path.join(dir, ".browserdock.json"), JSON.stringify(record, null, 2));
  return record;
}

export function getContextRecord(id: string): ContextRecord | null {
  const dir = path.join(PROFILES_DIR, id);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(id) || !fs.existsSync(dir)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, ".browserdock.json"), "utf8"));
  } catch {
    const stat = fs.statSync(dir);
    return { id, name: id, createdAt: stat.birthtime.toISOString(), updatedAt: stat.mtime.toISOString() };
  }
}
