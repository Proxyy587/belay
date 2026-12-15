// Reads the output of a check (tsc, eslint, bun test, jest and vitest, cargo, swift, go, pytest) into failures a person can click.
// It only reads text: it never runs anything. A line it does not understand is ignored; the tail of the output is always kept as well.
import { existsSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { CheckFailure } from "@belay/protocol";

const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;
export const stripAnsi = (s: string) => s.replace(ANSI, "");

export const MAX_FAILURES = 60;
const MAX_STACK = 14;

type Where = { file: string; line: number; col?: number };

/** A stack frame line: `at fn (file:1:2)` or `at file:1:2`. */
const FRAME = /^\s*at\s+(?:.*?\s+\()?((?:[A-Za-z]:)?[^():\s][^():]*?):(\d+)(?::(\d+))?\)?\s*$/;
const isFrame = (l: string) => /^\s+at\s/.test(l);

class Locator {
  constructor(private wsRoot: string, private dir: string) {}
  /** A path as the tool printed it, to a path inside the workspace that exists; null when it is not ours or not a file. */
  rel(p: string): string | null {
    const abs = isAbsolute(p) ? resolve(p) : resolve(this.dir, p);
    const r = relative(this.wsRoot, abs);
    if (!r || r.startsWith("..") || isAbsolute(r)) return null;
    if (r.split(sep).includes("node_modules")) return null;
    return existsSync(abs) ? r.split(sep).join("/") : null;
  }
  where(p: string, line: string, col?: string): Where | null {
    const f = this.rel(p);
    const n = Number(line);
    return f && n > 0 ? { file: f, line: n, ...(col && Number(col) > 0 ? { col: Number(col) } : {}) } : null;
  }
}

export function parseOutput(raw: string, wsRoot: string, dir: string): { failures: CheckFailure[]; more: number } {
  const loc = new Locator(wsRoot, dir);
  const lines = stripAnsi(raw).replace(/\r\n/g, "\n").split("\n");
  const out: CheckFailure[] = [];
  const seen = new Set<string>();
  const add = (f: CheckFailure) => {
    const key = `${f.kind}|${f.file ?? ""}|${f.line ?? ""}|${f.title}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ ...f, title: f.title.slice(0, 300), message: f.message.slice(0, 2000), stack: f.stack.slice(0, MAX_STACK) });
  };
  const frameWhere = (frames: string[]): Where | null => {
    for (const f of frames) { const m = f.match(FRAME); if (m) { const w = loc.where(m[1]!, m[2]!, m[3]); if (w) return w; } }
    return null;
  };

  // State for the multi-line shapes.
  let unhandled = false, dashes = 0;
  let lastErr: { message: string; stack: string[] } | null = null;
  let eslintFile: string | null = null;
  let cargo: { message: string } | null = null;
  let jest: { title: string; message: string[]; stack: string[] } | null = null;
  const closeJest = () => {
    if (!jest) return;
    const w = frameWhere(jest.stack);
    add({ kind: "test", title: jest.title, message: jest.message.join("\n").trim() || jest.title, ...(w ?? {}), stack: jest.stack.map((s) => s.trim()) });
    jest = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;

    // jest / vitest: "  ● Suite › test" then the message, then frames.
    const jh = l.match(/^\s*●\s+(.+?)\s*$/);
    if (jh && !/^Console\b/.test(jh[1]!)) { closeJest(); jest = { title: jh[1]!, message: [], stack: [] }; continue; }
    if (jest) {
      if (isFrame(l)) { if (!/node_modules/.test(l)) jest.stack.push(l); continue; }
      if (/^(Test Suites:|Tests:|Snapshots:|Time:|Ran all)/.test(l.trim())) { closeJest(); }
      else { if (l.trim() && jest.message.length < 12 && !jest.stack.length) jest.message.push(l.trim()); continue; }
    }

    // bun test: "# Unhandled error between tests", "error: msg" + frames, "(fail) name".
    if (/^# Unhandled error between tests/.test(l)) { unhandled = true; dashes = 0; continue; }
    if (/^-{10,}$/.test(l.trim())) { if (unhandled && ++dashes >= 2) unhandled = false; continue; }
    const em = l.match(/^error: (.*)$/);
    if (em) {
      const message = [em[1]!];
      const stack: string[] = [];
      let j = i + 1;
      for (; j < lines.length; j++) {
        const n = lines[j]!;
        if (isFrame(n)) { if (!/node_modules/.test(n)) stack.push(n.trim()); continue; }
        if (n.trim() === "" && !stack.length) {
          let k = j + 1;
          while (k < lines.length && lines[k]!.trim() === "") k++;
          const nx = lines[k] ?? "";
          if (isFrame(nx) || (nx.trim() && !/^\(fail\)|^# |^-{10,}$|^error: /.test(nx.trim()) && message.length < 8)) { message.push(""); continue; }
          break;
        }
        if (stack.length) break;
        if (/^\(fail\)|^# |^-{10,}$|^error: /.test(n.trim())) break;
        if (message.length < 8) message.push(n.trim());
      }
      i = j - 1;
      const msg = message.join("\n").trim();
      if (unhandled) {
        const w = frameWhere(stack);
        add({ kind: "unhandled", title: `Unhandled error between tests: ${message[0]}`, message: msg, ...(w ?? {}), stack });
        lastErr = null;
      } else lastErr = { message: msg, stack };
      continue;
    }
    const fm = l.match(/^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/);
    if (fm) {
      const e = lastErr; lastErr = null;
      const w = e ? frameWhere(e.stack) : null;
      add({ kind: "test", title: fm[1]!, message: e?.message ?? "Failed", ...(w ?? {}), stack: e?.stack ?? [] });
      continue;
    }
    if (lastErr && !isFrame(l) && l.trim()) { if (lastErr.stack.length) add({ kind: "error", title: lastErr.message.split("\n")[0]!, message: lastErr.message, ...(frameWhere(lastErr.stack) ?? {}), stack: lastErr.stack }); lastErr = null; }

    // tsc: "file(1,2): error TS1: msg" and the pretty "file:1:2 - error TS1: msg".
    const ts = l.match(/^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.*)$/) ?? l.match(/^(.+?):(\d+):(\d+)\s+-\s+error\s+(TS\d+):\s+(.*)$/);
    if (ts) {
      const msg = [ts[5]!];
      for (let k = i + 1; k < lines.length && /^\s{2,}\S/.test(lines[k]!) && msg.length < 4; k++) { msg.push(lines[k]!.trim()); }
      const w = loc.where(ts[1]!, ts[2]!, ts[3]);
      add({ kind: "error", title: `${ts[4]}: ${ts[5]}`, message: msg.join("\n"), ...(w ?? {}), stack: [] });
      continue;
    }

    // eslint "stylish": a path line, then "  12:5  error  message  rule".
    if (/^\S.*\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/.test(l) && !/\s{2,}/.test(l)) { eslintFile = l.trim(); continue; }
    const es = l.match(/^\s+(\d+):(\d+)\s+error\s+(.*?)(?:\s{2,}(\S+))?$/);
    if (es && eslintFile) {
      const w = loc.where(eslintFile, es[1]!, es[2]);
      add({ kind: "error", title: es[4] ? `${es[4]}: ${es[3]}` : es[3]!, message: es[3]!, ...(w ?? {}), stack: [] });
      continue;
    }
    if (l.trim() === "") eslintFile = eslintFile && /^\s*$/.test(l) ? null : eslintFile;

    // cargo: "error[E0308]: msg" then "  --> src/main.rs:3:5".
    const ce = l.match(/^error(?:\[[A-Z]\d+\])?: (.*)$/);
    if (ce) { cargo = /^(could not compile|aborting due to)/.test(ce[1]!) ? null : { message: ce[1]! }; continue; }
    const ca = l.match(/^\s*--> (.+?):(\d+):(\d+)\s*$/);
    if (ca && cargo) { const w = loc.where(ca[1]!, ca[2]!, ca[3]); add({ kind: "error", title: cargo.message, message: cargo.message, ...(w ?? {}), stack: [] }); cargo = null; continue; }

    // pytest summary: "FAILED tests/test_x.py::test_a - AssertionError: boom".
    const py = l.match(/^(FAILED|ERROR) (\S+?)::(\S+)(?: - (.*))?$/);
    if (py) {
      const f = loc.rel(py[2]!);
      add({ kind: "test", title: py[3]!, message: py[4] ?? "Failed", ...(f ? { file: f } : {}), stack: [] });
      continue;
    }

    // swift, gcc, go, eslint-unix: "path:line:col: error: msg" (go and eslint-unix leave the "error:" out).
    const g = l.match(/^((?:[A-Za-z]:)?[^\s:][^:]*\.[A-Za-z0-9]{1,6}):(\d+):(?:(\d+):)?\s+(.*)$/);
    if (g && !/^(warning|note|remark)\b/.test(g[4]!) && !isFrame(l)) {
      const w = loc.where(g[1]!, g[2]!, g[3]);
      if (w) { const msg = g[4]!.replace(/^(?:fatal )?error:\s*/, ""); add({ kind: "error", title: msg, message: msg, ...w, stack: [] }); }
    }
  }
  closeJest();
  if (lastErr?.stack.length) add({ kind: "error", title: lastErr.message.split("\n")[0]!, message: lastErr.message, ...(frameWhere(lastErr.stack) ?? {}), stack: lastErr.stack });
  return { failures: out.slice(0, MAX_FAILURES), more: Math.max(0, out.length - MAX_FAILURES) };
}

/** The last lines of the output (for a failure with nothing to link to). */
export function tailOf(raw: string, lines = 24): string {
  const t = stripAnsi(raw).trimEnd().split("\n").slice(-lines).join("\n");
  return t.length > 2900 ? `…${t.slice(-2900)}` : t;
}
