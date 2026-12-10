const useColor = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (code: number, s: string) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);

export const c = {
  dim: (s: string) => paint(2, s),
  red: (s: string) => paint(31, s),
  green: (s: string) => paint(32, s),
  yellow: (s: string) => paint(33, s),
  cyan: (s: string) => paint(36, s),
  bold: (s: string) => paint(1, s),
};

let quiet = false;
export function setQuiet(value: boolean) {
  quiet = value;
}

function stamp() {
  return c.dim(new Date().toISOString().slice(11, 23));
}

export const log = {
  info(msg: string) {
    if (!quiet) process.stderr.write(`${stamp()} ${msg}\n`);
  },
  warn(msg: string) {
    process.stderr.write(`${stamp()} ${c.yellow("warn")} ${msg}\n`);
  },
  error(msg: string) {
    process.stderr.write(`${stamp()} ${c.red("error")} ${msg}\n`);
  },
};
