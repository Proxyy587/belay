// Reports: files a buddy writes for you (a research summary, a CSV, a page). They live in one folder Belay owns and nowhere else, so
// writing one is not a write outside the allowed folders. Names are flat (no paths), the format decides the extension, and nothing is
// ever overwritten silently: a clash gets a number. Limits keep a runaway agent from filling the disk.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Report, ReportFormat } from "@belay/protocol";

export type Result<T> = { ok: true; value: T } | { ok: false; why: string };
export const MAX_REPORTS = 300;
export const MAX_REPORT_BYTES = 2_000_000;
const FORMATS: ReportFormat[] = ["md", "html", "csv", "txt", "json"];
const SEP = "~";

/** "Weekly prices / mugs!" -> "weekly-prices-mugs". */
export function slug(s: string): string {
  const t = s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return t || "report";
}

export class Reports {
  constructor(readonly dir: string, private now: () => Date = () => new Date()) {}

  private ensure() { mkdirSync(this.dir, { recursive: true, mode: 0o700 }); }
  private fmt(name: string): ReportFormat | null {
    const e = name.slice(name.lastIndexOf(".") + 1) as ReportFormat;
    return FORMATS.includes(e) ? e : null;
  }
  /** Only plain file names from our own folder: no slashes, no dots at the start, a known extension. */
  private valid(name: string): boolean { return /^[a-z0-9][a-z0-9._~-]{0,118}$/.test(name) && !name.includes("..") && this.fmt(name) !== null; }

  list(): Report[] {
    if (!existsSync(this.dir)) return [];
    const out: Report[] = [];
    for (const name of readdirSync(this.dir)) {
      if (!this.valid(name)) continue;
      try {
        const st = statSync(join(this.dir, name));
        if (!st.isFile()) continue;
        const by = name.includes(SEP) ? name.split(SEP)[0]! : "";
        out.push({ name, format: this.fmt(name)!, bytes: st.size, createdAt: st.mtime.toISOString(), by });
      } catch { /* a file that vanished is not listed */ }
    }
    return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  write(title: string, format: ReportFormat, text: string, by = ""): Result<Report> {
    if (!FORMATS.includes(format)) return { ok: false, why: `format must be one of ${FORMATS.join(", ")}` };
    if (!text.trim()) return { ok: false, why: "the report is empty" };
    if (Buffer.byteLength(text) > MAX_REPORT_BYTES) return { ok: false, why: `a report may be at most ${MAX_REPORT_BYTES / 1_000_000} MB` };
    if (this.list().length >= MAX_REPORTS) return { ok: false, why: `there are already ${MAX_REPORTS} reports: delete some first` };
    this.ensure();
    const stamp = this.now().toISOString().slice(0, 10);
    const base = `${stamp}-${slug(title)}`;
    let name = `${base}.${format}`;
    for (let i = 2; existsSync(join(this.dir, name)); i++) name = `${base}-${i}.${format}`;
    // The thread that wrote it is kept in the listing only; a name is never built from agent-controlled text beyond the slug.
    const tmp = join(this.dir, `.${name}.tmp`);
    writeFileSync(tmp, text, { mode: 0o600 });
    renameSync(tmp, join(this.dir, name));
    const st = statSync(join(this.dir, name));
    return { ok: true, value: { name, format, bytes: st.size, createdAt: st.mtime.toISOString(), by } };
  }

  read(name: string, max = 400_000): Result<{ text: string; truncated: boolean }> {
    if (!this.valid(name)) return { ok: false, why: "that is not a report" };
    const p = join(this.dir, name);
    if (!existsSync(p)) return { ok: false, why: "no such report" };
    const raw = readFileSync(p, "utf8");
    return { ok: true, value: raw.length > max ? { text: raw.slice(0, max), truncated: true } : { text: raw, truncated: false } };
  }

  path(name: string): Result<string> {
    if (!this.valid(name) || !existsSync(join(this.dir, name))) return { ok: false, why: "no such report" };
    return { ok: true, value: join(this.dir, name) };
  }

  remove(name: string): boolean {
    if (!this.valid(name)) return false;
    try { rmSync(join(this.dir, name)); return true; } catch { return false; }
  }
}
