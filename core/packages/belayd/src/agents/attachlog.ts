// What was attached in each thread (a picture, a file, a long paste kept as a file), so the Attachments tab can list it after a restart.
// Only names, paths on this Mac, sizes and times are kept, never the contents. A file that is gone is left out of the list.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface AttachmentRecord { name: string; path: string; mime?: string; size: number; image: boolean; at: string }
const MAX_PER_THREAD = 200;
const MAX_THREADS = 300;

export class AttachmentLog {
  private threads = new Map<string, AttachmentRecord[]>();

  constructor(private file?: string, private now: () => Date = () => new Date()) {
    if (file && existsSync(file)) {
      try {
        const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, AttachmentRecord[]>;
        for (const [k, v] of Object.entries(raw)) if (Array.isArray(v)) this.threads.set(k, v.filter((r) => r && typeof r.path === "string" && typeof r.name === "string").slice(-MAX_PER_THREAD));
      } catch { /* an unreadable list is an empty one */ }
    }
  }

  /** Remember what a message carried. Oldest first inside, so the newest are at the end. */
  record(ws: string, items: { name: string; path: string; mime?: string }[]) {
    if (!items.length) return;
    const list = this.threads.get(ws) ?? [];
    for (const it of items) {
      let size = 0;
      try { size = statSync(it.path).size; } catch { continue; }
      list.push({ name: it.name, path: it.path, ...(it.mime ? { mime: it.mime } : {}), size, image: it.mime?.startsWith("image/") === true, at: this.now().toISOString() });
    }
    if (list.length > MAX_PER_THREAD) list.splice(0, list.length - MAX_PER_THREAD);
    this.threads.delete(ws);
    this.threads.set(ws, list);
    for (const k of this.threads.keys()) { if (this.threads.size <= MAX_THREADS) break; this.threads.delete(k); }
    this.save();
  }

  /** Newest first. Files that no longer exist are skipped. */
  list(ws: string): AttachmentRecord[] {
    return (this.threads.get(ws) ?? []).filter((r) => existsSync(r.path)).slice().reverse();
  }

  forget(ws: string) { if (this.threads.delete(ws)) this.save(); }

  private save() {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.threads)), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* losing the list only costs the gallery */ }
  }
}
