// How each workspace's terminals are arranged (tabs and splits). The Mac app draws the arrangement and hands it over as one opaque string;
// belayd only keeps it, so it is there after a restart. A small file, written on change (never on a timer).
import { readFileSync, writeFileSync, renameSync } from "node:fs";

const MAX_WORKSPACES = 200;

export class LayoutStore {
  private items = new Map<string, string>();
  constructor(private file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
      for (const [k, v] of Object.entries(raw)) if (typeof v === "string") this.items.set(k, v);
    } catch { /* none yet, or unreadable: start empty */ }
  }
  get(workspace: string): string | null { return this.items.get(workspace) ?? null; }
  set(workspace: string, layout: string) {
    if (this.items.get(workspace) === layout) return;
    this.items.delete(workspace); // the newest goes last, so the oldest is the one dropped
    this.items.set(workspace, layout);
    while (this.items.size > MAX_WORKSPACES) this.items.delete(this.items.keys().next().value as string);
    try {
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.items)), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* not remembered this time */ }
  }
}
