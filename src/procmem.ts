import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function processTreeMemoryMB(marker: string): Promise<number | null> {
  if (process.platform === "win32") return null;
  try {
    const { stdout } = await exec("ps", ["-axo", "pid=,ppid=,rss=,command="], { maxBuffer: 32 * 1024 * 1024 });
    const procs = stdout
      .split("\n")
      .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
      .filter((m): m is RegExpMatchArray => !!m)
      .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), command: m[4] }));
    const roots = procs.filter((p) => p.command.includes(marker) && !p.command.includes("--type="));
    if (!roots.length) return null;
    const children = new Map<number, typeof procs>();
    for (const p of procs) {
      const list = children.get(p.ppid) ?? [];
      list.push(p);
      children.set(p.ppid, list);
    }
    let total = 0;
    const seen = new Set<number>();
    const stack = [...roots];
    while (stack.length) {
      const p = stack.pop()!;
      if (seen.has(p.pid)) continue;
      seen.add(p.pid);
      total += p.rss;
      stack.push(...(children.get(p.pid) ?? []));
    }
    return Math.round(total / 1024);
  } catch {
    return null;
  }
}
