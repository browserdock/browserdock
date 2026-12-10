import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { RECORDINGS_DIR } from "./paths.js";

export type RecordingMeta = {
  id: string;
  sessionId: string;
  profile: string | null;
  title: string;
  url: string;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  frames: number;
  actions: number;
  width: number;
  height: number;
};

export type RecordingEvent = { t: number; type: string; [key: string]: unknown };

const MIN_FRAME_INTERVAL = 120;

export class Recorder {
  readonly meta: RecordingMeta;
  readonly dir: string;
  private readonly started = Date.now();
  private lastWrite = 0;
  private pending: { data: string; width: number; height: number } | null = null;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(sessionId: string, profile: string | null, url: string, title: string) {
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+/, "");
    const id = `${stamp}-${crypto.randomBytes(3).toString("hex")}`;
    this.dir = path.join(RECORDINGS_DIR, id);
    fs.mkdirSync(path.join(this.dir, "frames"), { recursive: true });
    this.meta = {
      id,
      sessionId,
      profile,
      title,
      url,
      startedAt: new Date(this.started).toISOString(),
      endedAt: null,
      durationMs: 0,
      frames: 0,
      actions: 0,
      width: 0,
      height: 0,
    };
    this.saveMeta();
  }

  private saveMeta() {
    fs.writeFileSync(path.join(this.dir, "meta.json"), JSON.stringify(this.meta, null, 2));
  }

  frame(frame: { data: string; width: number; height: number }) {
    if (this.stopped) return;
    this.pending = frame;
    const wait = MIN_FRAME_INTERVAL - (Date.now() - this.lastWrite);
    if (wait <= 0) this.flush();
    else if (!this.timer) this.timer = setTimeout(() => this.flush(), wait);
  }

  private flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const frame = this.pending;
    if (!frame) return;
    this.pending = null;
    this.lastWrite = Date.now();
    const n = ++this.meta.frames;
    this.meta.width = frame.width;
    this.meta.height = frame.height;
    fs.writeFileSync(path.join(this.dir, "frames", `${n}.jpg`), Buffer.from(frame.data, "base64"));
    fs.appendFileSync(
      path.join(this.dir, "frames.jsonl"),
      JSON.stringify({ n, t: this.lastWrite - this.started, w: frame.width, h: frame.height }) + "\n",
    );
  }

  event(type: string, data: Record<string, unknown>) {
    if (this.stopped) return;
    if (type === "action") this.meta.actions++;
    fs.appendFileSync(path.join(this.dir, "events.jsonl"), JSON.stringify({ t: Date.now() - this.started, type, ...data }) + "\n");
  }

  stop(current?: { url: string; title: string }): RecordingMeta {
    if (!this.stopped) {
      if (current && (!this.meta.url || this.meta.url === "about:blank")) {
        this.meta.url = current.url;
        this.meta.title = current.title;
      }
      this.flush();
      this.stopped = true;
      this.meta.endedAt = new Date().toISOString();
      this.meta.durationMs = Date.now() - this.started;
      this.saveMeta();
    }
    return this.meta;
  }
}

function readJsonl<T>(file: string): T[] {
  try {
    return fs
      .readFileSync(file, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as T);
  } catch {
    return [];
  }
}

const ID = /^[0-9TZ]+-[0-9a-f]{6}$/;

export function listRecordings(): RecordingMeta[] {
  let names: string[] = [];
  try {
    names = fs.readdirSync(RECORDINGS_DIR).filter((n) => ID.test(n));
  } catch {
    return [];
  }
  const out: RecordingMeta[] = [];
  for (const name of names) {
    const meta = readRecordingMeta(name);
    if (meta) out.push(meta);
  }
  return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

function readRecordingMeta(id: string): RecordingMeta | null {
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(RECORDINGS_DIR, id, "meta.json"), "utf8")) as RecordingMeta;
    if (!meta.endedAt) {
      const frames = readJsonl<{ t: number }>(path.join(RECORDINGS_DIR, id, "frames.jsonl"));
      meta.frames = frames.length;
      meta.durationMs = frames.at(-1)?.t ?? 0;
    }
    return meta;
  } catch {
    return null;
  }
}

export function getRecording(id: string) {
  if (!ID.test(id)) return null;
  const meta = readRecordingMeta(id);
  if (!meta) return null;
  const dir = path.join(RECORDINGS_DIR, id);
  return {
    meta,
    frames: readJsonl<{ n: number; t: number; w: number; h: number }>(path.join(dir, "frames.jsonl")),
    events: readJsonl<RecordingEvent>(path.join(dir, "events.jsonl")),
  };
}

export function recordingFramePath(id: string, n: number) {
  if (!ID.test(id) || !Number.isInteger(n) || n < 1) return null;
  const file = path.join(RECORDINGS_DIR, id, "frames", `${n}.jpg`);
  return fs.existsSync(file) ? file : null;
}

export function deleteRecording(id: string) {
  if (!ID.test(id)) throw new Error("Invalid recording id");
  fs.rmSync(path.join(RECORDINGS_DIR, id), { recursive: true, force: true });
}
