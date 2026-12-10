// Plain-language narration (B-090): one calm sentence about what the agent is doing right now, built only from the kind of tool it is using
// and how many in a row. No model call, and by construction nothing from the work itself: no file names, commands, output or secrets can
// appear in a sentence, because only a category and a count are ever read from an event (never `detail`, never the path or command text).
import type { AgentEvent } from "@belay/protocol";

type Kind = "read" | "edit" | "tests" | "build" | "types" | "style" | "install" | "git" | "command" | "code-search" | "web-search" | "browse" | "helper" | "connector" | "other" | "think" | "write" | "compact";
interface Item { kind: Kind; id: string | null }

/** What the tool row's title says it is. Titles start with a verb (see claude.ts `toolTitle`); anything else is "other". */
export function classify(title: string): Kind {
  if (/^Read\b/.test(title)) return "read";
  if (/^(Edited|Wrote)\b/.test(title)) return "edit";
  if (/^Searched the web\b/.test(title)) return "web-search";
  if (/^Searched\b/.test(title)) return "code-search";
  if (/^Browsed\b/.test(title)) return "browse";
  if (/^Started a sub-agent\b/.test(title)) return "helper";
  if (/^Connector\b/.test(title)) return "connector";
  if (/^Ran\b/.test(title)) return command(title.slice(3).trim());
  return "other";
}

function command(cmd: string): Kind {
  // Leading `VAR=value` words and a `cd x &&` prefix are not the command.
  const c = cmd.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, "").replace(/^cd\s+\S+\s*&&\s*/, "");
  if (/^(pytest|jest|vitest|mocha|rspec|phpunit)\b/.test(c)) return "tests";
  if (/^(bun|npm|pnpm|yarn|cargo|go|swift|deno|dotnet|mvn|gradle|make|xcodebuild|python3?|uv)\b.*\b(test|tests)\b/.test(c)) return "tests";
  if (/^tsc\b/.test(c)) return /--noEmit\b/.test(c) ? "types" : "build";
  if (/^(swift|cargo|go|make|xcodebuild|gradle|mvn|dotnet)\b.*\bbuild\b/.test(c) || /^(bun|npm|pnpm|yarn)\s+(run\s+)?build\b/.test(c) || /^make\b/.test(c)) return "build";
  if (/^(npm|pnpm|yarn|bun|pip3?|brew|cargo|gem|poetry|uv)\b.*\b(install|add|i)\b/.test(c)) return "install";
  if (/^(eslint|prettier|swiftlint|ruff|biome|clippy)\b/.test(c)) return "style";
  if (/^git\b/.test(c)) return "git";
  return "command";
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("N", String(n)));

function say(kind: Kind, n: number): string {
  switch (kind) {
    case "read": return plural(n, "reading a file", "reading N files");
    case "edit": return plural(n, "editing a file", "editing N files");
    case "tests": return "running the tests";
    case "build": return "building the project";
    case "types": return "checking the types";
    case "style": return "checking the code style";
    case "install": return "installing packages";
    case "git": return "checking the git state";
    case "command": return "running a command";
    case "code-search": return "searching the code";
    case "web-search": return "searching the web";
    case "browse": return "reading a web page";
    case "helper": return "handing a piece to a helper";
    case "connector": return "asking a connected app";
    case "think": return "thinking it through";
    case "write": return "writing the answer";
    case "compact": return "tidying up its memory of the chat";
    case "other": return "working on the next step";
  }
}

/** The running picture of one turn: what has happened, in order, and what waits for you. */
class Run {
  items: Item[] = [];
  asking = new Set<string>();

  add(e: AgentEvent) {
    switch (e.kind) {
      case "tool": {
        // The same id again is an update (done, failed, a late title): it is not a new piece of work.
        if (this.items.some((i) => i.id === e.id)) break;
        if (e.title) this.items.push({ kind: classify(e.title), id: e.id });
        break;
      }
      case "thought": if (this.items.at(-1)?.kind !== "think") this.items.push({ kind: "think", id: null }); break;
      case "text": if (this.items.at(-1)?.kind !== "write") this.items.push({ kind: "write", id: null }); break;
      case "compacted": this.items.push({ kind: "compact", id: null }); break;
      case "approval": this.asking.add(e.id); break;
      case "approval.resolved": this.asking.delete(e.id); break;
      case "done": this.items = []; this.asking.clear(); break;
      default: break;
    }
    if (this.items.length > 400) this.items.splice(0, this.items.length - 400);
  }

  sentence(): string | null {
    if (this.asking.size) return "waiting for your answer";
    const last = this.items.at(-1);
    if (!last) return null;
    let n = 0;
    const seen = new Set<string>();
    for (let i = this.items.length - 1; i >= 0 && this.items[i]!.kind === last.kind; i--) {
      const id = this.items[i]!.id;
      if (id === null) { n++; continue; }
      if (!seen.has(id)) { seen.add(id); n++; }
    }
    return say(last.kind, n);
  }
}

/** One sentence for what the events so far (this turn) amount to now, or null when there is nothing to say. */
export function narrate(events: AgentEvent[]): string | null {
  const run = new Run();
  for (const e of events) run.add(e);
  return run.sentence();
}

export interface NarratorOptions {
  emit(thread: string, text: string): void;
  now?: () => number;
  /** The least time between two lines for a thread. */
  intervalMs?: number;
  /** Run `fn` after `ms`; returns a cancel function. */
  after?: (ms: number, fn: () => void) => () => void;
}

/** Turns a thread's events into narration lines: at most one per `intervalMs`, only when the sentence changed, the newest wins. */
export class Narrator {
  private threads = new Map<string, { run: Run; last: string | null; lastAt: number; cancel: (() => void) | null }>();
  private now: () => number;
  private interval: number;
  private after: (ms: number, fn: () => void) => () => void;

  constructor(private o: NarratorOptions) {
    this.now = o.now ?? Date.now;
    this.interval = o.intervalMs ?? 1000;
    this.after = o.after ?? ((ms, fn) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return () => clearTimeout(t); });
  }

  event(thread: string, e: AgentEvent) {
    let t = this.threads.get(thread);
    if (!t) this.threads.set(thread, (t = { run: new Run(), last: null, lastAt: -Infinity, cancel: null }));
    t.run.add(e);
    if (e.kind === "done") { t.cancel?.(); t.cancel = null; t.last = null; t.lastAt = -Infinity; return; }
    this.consider(thread, t);
  }

  private consider(thread: string, t: { run: Run; last: string | null; lastAt: number; cancel: (() => void) | null }) {
    const s = t.run.sentence();
    if (s === null || s === t.last) return;
    const wait = t.lastAt + this.interval - this.now();
    if (wait <= 0) {
      t.cancel?.(); t.cancel = null;
      t.last = s; t.lastAt = this.now();
      this.o.emit(thread, s);
    } else if (!t.cancel) {
      t.cancel = this.after(wait, () => { t.cancel = null; this.consider(thread, t); });
    }
  }

  close() {
    for (const t of this.threads.values()) { t.cancel?.(); t.cancel = null; }
    this.threads.clear();
  }
}
