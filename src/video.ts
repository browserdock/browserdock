import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { RECORDINGS_DIR } from "./paths.js";
import { getRecording } from "./recorder.js";

const exec = promisify(execFile);

export async function ffmpegPath(): Promise<string | null> {
  const candidate = process.env.BROWSERDOCK_FFMPEG ?? "ffmpeg";
  try {
    await exec(candidate, ["-version"], { timeout: 5000 });
    return candidate;
  } catch {
    return null;
  }
}

const building = new Map<string, Promise<string>>();

export async function recordingVideo(id: string): Promise<string> {
  const rec = getRecording(id);
  if (!rec) throw new Error(`No recording "${id}"`);
  if (!rec.meta.endedAt) throw Object.assign(new Error("This recording is still running. Stop it first."), { status: 409 });
  const dir = path.join(RECORDINGS_DIR, id);
  const out = path.join(dir, "video.mp4");
  if (fs.existsSync(out)) return out;
  if (!rec.frames.length) throw Object.assign(new Error("This recording has no frames"), { status: 422 });
  const ffmpeg = await ffmpegPath();
  if (!ffmpeg) throw Object.assign(new Error("MP4 export needs ffmpeg. Install it (brew install ffmpeg / apt install ffmpeg) or set BROWSERDOCK_FFMPEG."), { status: 501 });
  let job = building.get(id);
  if (!job) {
    job = (async () => {
      const lines: string[] = [];
      const end = Math.max(rec.meta.durationMs, rec.frames.at(-1)!.t + 500);
      rec.frames.forEach((f, i) => {
        const next = i + 1 < rec.frames.length ? rec.frames[i + 1].t : end;
        lines.push(`file 'frames/${f.n}.jpg'`, `duration ${Math.max(0.04, (next - f.t) / 1000).toFixed(3)}`);
      });
      lines.push(`file 'frames/${rec.frames.at(-1)!.n}.jpg'`);
      const list = path.join(dir, "frames.txt");
      fs.writeFileSync(list, lines.join("\n") + "\n");
      const width = (rec.meta.width || 1280) & ~1;
      const height = (rec.meta.height || 800) & ~1;
      const tmp = path.join(dir, "video.tmp.mp4");
      try {
        await exec(
          ffmpeg,
          [
            "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list,
            "-vf", `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
            "-r", "25", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-movflags", "+faststart", tmp,
          ],
          { cwd: dir, timeout: 10 * 60_000 },
        );
        fs.renameSync(tmp, out);
      } finally {
        fs.rmSync(list, { force: true });
        fs.rmSync(tmp, { force: true });
      }
      return out;
    })().finally(() => building.delete(id));
    building.set(id, job);
  }
  return job;
}
