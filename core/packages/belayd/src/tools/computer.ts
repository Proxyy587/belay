// The Mac itself, made safe enough to ship as a Labs feature (T-20). The agent sees ONE window you choose, never the whole screen, and the
// default is "step by step": every click, key, scroll or typed word raises its own card that says exactly what will happen, and nothing runs
// until you allow it. There is no "always" for this reach, and no permission mode, saved grant or timeout can allow an action: a card that
// is not answered is refused (fail closed, ADR 0005 and 0047).
//
//  - A lease names the window and ends by itself (default five minutes), on Stop, Stop all, archive, app quit or `computer.revoke`.
//  - You can take control: while you hold it every action from the agent is refused; hand it back and the agent carries on.
//    Moving the mouse yourself while the agent is waiting counts as taking control.
//  - Password boxes are never typed into. Apps on the blocked list (computer-blocked.json, yours to edit) are never listed or touched.
//  - Every action is written to the log with a small before and after picture and shown in the activity feed and the run inspector.
//  - All OS work goes through ComputerBackend (platform/computer.ts), so Windows and Linux backends can be added without touching this.
// The ideas of lease, consent card and take-back come from reading how other tools frame it; the code is Belay's own.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { computerBackendFor, type AxNode, type ClickKind, type ComputerBackend, type WindowInfo } from "../platform/computer";
import { intentLabel, pictureToScreen, shotOf, type Shot } from "../platform/pointer";
import { ToolError, need, num, str, type ToolCtx, type ToolDef } from "./host";

export { realExec, type Exec } from "../platform/computer";

export const LEASE_MS = 5 * 60_000;
export const BATCH_STEPS = 5;
export const BATCH_MS = 2 * 60_000;
export const SHOT_WIDTH = 1280;
export const THUMB_WIDTH = 480;
export const DEFAULT_BLOCKED_FILE = join(import.meta.dir, "computer-blocked.json");

export type Action =
  | { kind: "click"; x: number; y: number; click: ClickKind }
  | { kind: "type"; text: string }
  | { kind: "key"; key: string; mods: string[] }
  | { kind: "scroll"; x: number; y: number; dx: number; dy: number }
  | { kind: "open"; name: string };

export interface ActionLog { n: number; at: string; thread: string; app: string; window: string; what: string; before: string | null; after: string | null; ok: boolean; error?: string }

/** What the agent is about to do, sent BEFORE it happens so the app can fly a pointer there (T-43). Points are screen points, see platform/pointer.ts. */
export interface ComputerIntent {
  id: string; phase: "pending" | "acting" | "done" | "refused";
  kind: "click" | "double" | "right" | "scroll" | "type" | "key" | "open"; label: string;
  x?: number; y?: number; picture?: { x: number; y: number };
  window?: { app: string; x: number; y: number; w: number; h: number }; shot?: Shot;
}

interface Lease { win: WindowInfo; until: number; scale: number; shot: Shot | null; nodes: AxNode[]; nodes: AxNode[]; cancel: () => void; botPointer: { x: number; y: number } | null }

export interface ComputerOptions {
  backend?: ComputerBackend;
  now?: () => number;
  /** Runs `fn` once after `ms`; returns a function that cancels it. Tests pass their own. */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** The app names that are off limits (read on every action, so edits to the file apply at once). */
  blocked?: () => string[];
  /** Where before and after pictures and the action log go. No folder, no pictures (tests). */
  logDir?: string;
  /** Wait after an action before the "after" picture. */
  settleMs?: number;
  leaseMs?: number;
  onChange?: (thread: string, active: boolean, why?: string) => void;
  onHold?: (thread: string, held: boolean) => void;
  onLog?: (entry: ActionLog) => void;
  /** Told before an action runs (and again when it ends) so a shell can show where the agent is about to act. */
  onIntent?: (thread: string, intent: ComputerIntent) => void;
  /** How long the pointer gets to fly before a click or scroll runs. Default 450 ms; tests pass 0. */
  leadMs?: number;
}

const realSchedule = (fn: () => void, ms: number) => { const t = setTimeout(fn, ms); t.unref?.(); return () => clearTimeout(t); };
const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 80);
const pt = (n: number) => Math.round(n);

/** Loads the blocked app list from the user's copy, writing it from the shipped defaults the first time. */
export function blockedFromFile(userFile?: string, defaults = DEFAULT_BLOCKED_FILE): () => string[] {
  const read = (f: string): string[] | null => {
    try { const j = JSON.parse(readFileSync(f, "utf8")); return Array.isArray(j.apps) ? j.apps.filter((a: unknown): a is string => typeof a === "string" && a.trim() !== "").map((a: string) => a.trim()) : null; } catch { return null; }
  };
  if (userFile && !existsSync(userFile)) { try { mkdirSync(dirname(userFile), { recursive: true }); copyFileSync(defaults, userFile); } catch { /* read-only: fall through to defaults */ } }
  return () => (userFile ? read(userFile) : null) ?? read(defaults) ?? [];
}

export class Computer {
  private leases = new Map<string, Lease>();
  private holds = new Set<string>();
  private allowance = new Map<string, { left: number; until: number }>();
  private listing = new Map<string, number>();
  private seq = 0;
  private intents = 0;
  private logged = 0;
  readonly backend: ComputerBackend;
  constructor(private o: ComputerOptions = {}) { this.backend = o.backend ?? computerBackendFor(); }
  private now() { return (this.o.now ?? Date.now)(); }
  private blocked() { return (this.o.blocked ?? blockedFromFile())().map((a) => a.toLowerCase()); }
  isBlocked(app: string) { const a = app.toLowerCase(); return this.blocked().some((b) => a.includes(b)); }

  // ---- the lease ------------------------------------------------------------------------------------------------------------
  active(thread: string): boolean {
    const l = this.leases.get(thread);
    if (l && l.until > this.now()) return true;
    if (l) this.revoke(thread, "The lease ran out");
    return false;
  }
  window(thread: string): WindowInfo | null { return this.active(thread) ? this.leases.get(thread)!.win : null; }
  start(thread: string, win: WindowInfo) {
    this.leases.get(thread)?.cancel();
    const ms = this.o.leaseMs ?? LEASE_MS;
    const cancel = (this.o.schedule ?? realSchedule)(() => this.revoke(thread, "The lease ran out"), ms);
    this.leases.set(thread, { win, until: this.now() + ms, scale: 1, shot: null, nodes: [], cancel, botPointer: null });
    this.o.onChange?.(thread, true);
  }
  revoke(thread?: string, why = "Stopped") {
    for (const t of thread ? [thread] : [...this.leases.keys()]) {
      const l = this.leases.get(t);
      this.allowance.delete(t); this.listing.delete(t);
      if (this.holds.delete(t)) this.o.onHold?.(t, false);
      if (l) { l.cancel(); this.leases.delete(t); this.o.onChange?.(t, false, why); }
    }
  }
  threads(): string[] { return [...this.leases.keys()].filter((t) => this.active(t)); }

  // ---- take control / hand back ---------------------------------------------------------------------------------------------
  /** You take the wheel: every action from the agent is refused until you hand back. Ends any "next 5 steps" allowance. */
  takeControl(thread: string) { this.allowance.delete(thread); if (!this.holds.has(thread)) { this.holds.add(thread); this.o.onHold?.(thread, true); } }
  async handBack(thread: string) {
    if (this.holds.delete(thread)) this.o.onHold?.(thread, false);
    const l = this.leases.get(thread);
    if (l) l.botPointer = await this.backend.pointer().catch(() => null); // where you left the pointer is the new baseline
  }
  holding(thread: string) { return this.holds.has(thread); }
  /** Which threads currently hold the wheel for the user: a protocol request with no thread applies to all. */
  holders() { return [...this.holds]; }

  // ---- looking --------------------------------------------------------------------------------------------------------------
  /** Windows you could let the agent use: blocked apps are left out entirely. */
  async windows(): Promise<WindowInfo[]> { return (await this.backend.listWindows()).filter((w) => !this.isBlocked(w.app)); }
  listingAllowed(thread: string) { return this.active(thread) || (this.listing.get(thread) ?? 0) > this.now(); }
  allowListing(thread: string) { this.listing.set(thread, this.now() + (this.o.leaseMs ?? LEASE_MS)); }

  async look(thread: string): Promise<{ png: Buffer; width: number; text: string }> {
    const l = this.need(thread);
    const win = await this.fresh(l);
    const shot = await this.backend.screenshot(win, SHOT_WIDTH);
    l.scale = shot.scale;
    l.shot = shotOf(win, shot.width, shot.scale);
    const nodes = await this.backend.axNodes(win);
    l.nodes = nodes;
    const lines = nodes.slice(0, 120).map((n) => `- ${n.role.toLowerCase()}${n.secure ? " (password, never typed into)" : ""}${n.name ? ` "${n.name}"` : ""} at ${pt((n.x - win.x) / shot.scale)},${pt((n.y - win.y) / shot.scale)} size ${pt(n.w / shot.scale)}x${pt(n.h / shot.scale)}`);
    return { png: shot.png, width: shot.width, text: `${win.app} - ${win.title || "untitled"}, ${shot.width} px wide. Coordinates are pixels of this picture.${lines.length ? `\nControls:\n${lines.join("\n")}` : ""}` };
  }

  private need(thread: string): Lease {
    if (!this.active(thread)) throw new ToolError("No lease. Call computer_windows, then computer_screenshot with a window id, to ask the user for one.");
    return this.leases.get(thread)!;
  }
  /** The leased window as it is now (it may have moved or closed). */
  private async fresh(l: Lease): Promise<WindowInfo> {
    const w = (await this.backend.listWindows()).find((x) => x.id === l.win.id);
    if (!w) throw new ToolError("The window you were using is gone.");
    if (this.isBlocked(w.app)) throw new ToolError(`${w.app} is on the blocked list.`);
    l.win = w;
    return w;
  }

  // ---- acting ---------------------------------------------------------------------------------------------------------------
  describe(thread: string, a: Action): string {
    const l = this.leases.get(thread);
    const where = l ? l.win.app : "the Mac";
    switch (a.kind) {
      case "click": {
        const node = l ? this.nodeAt(l, a.x, a.y) : null;
        const verb = a.click === "double" ? "Double-click" : a.click === "right" ? "Right-click" : "Click";
        const target = node ? `the ${node.name ? `"${node.name}" ` : ""}${node.role.toLowerCase()}` : "the point";
        return `${verb} ${target} in ${where} at (${pt(a.x)}, ${pt(a.y)})`;
      }
      case "type": return `Type "${a.text.length > 120 ? `${a.text.slice(0, 120)}...` : a.text}" in ${where}`;
      case "key": return `Press ${[...a.mods, a.key].join("+")} in ${where}`;
      case "scroll": return `Scroll ${a.dy ? `${a.dy > 0 ? "down" : "up"} ${Math.abs(a.dy)}` : `${a.dx > 0 ? "right" : "left"} ${Math.abs(a.dx)}`} lines in ${where} at (${pt(a.x)}, ${pt(a.y)})`;
      case "open": return `Open the app ${a.name}`;
    }
  }
  private nodeAt(l: Lease, px: number, py: number): AxNode | null {
    const gx = l.win.x + px * l.scale, gy = l.win.y + py * l.scale;
    const hits = l.nodes.filter((n) => gx >= n.x && gx <= n.x + n.w && gy >= n.y && gy <= n.y + n.h);
    return hits.sort((p, q) => p.w * p.h - q.w * q.h)[0] ?? null;
  }

  /** Runs one action after every check and, unless a step allowance covers it, your answer on its own card. */
  async perform(ctx: ToolCtx, a: Action): Promise<string> {
    const thread = ctx.thread;
    if (a.kind === "open") {
      if (this.isBlocked(a.name)) throw new ToolError(`${a.name} is on the blocked list, so I will not open it.`);
      if (this.holds.has(thread)) throw new ToolError("The user has taken control. Wait until they hand it back.");
      await this.consent(ctx, this.describe(thread, a), "Opens an app on the user's Mac.");
      await this.backend.openApp(a.name);
      this.log(thread, undefined, a, null, null, true);
      return `Opened ${a.name}. Call computer_windows to find its window.`;
    }
    const l = this.need(thread);
    await this.guard(thread, l, a);
    const what = this.describe(thread, a);
    const intent = this.intentOf(l, a);
    this.o.onIntent?.(thread, { ...intent, phase: "pending" });
    try {
      await this.consent(ctx, what, `${l.win.app} - ${l.win.title || "untitled"}. Stop or Esc ends the lease at once.`);
      // The world may have changed while the card waited: look again before touching anything.
      if (!this.active(thread)) throw new ToolError("The lease ended before the action ran.");
      await this.guard(thread, l, a);
      this.o.onIntent?.(thread, { ...intent, phase: "acting" });
      // Let the pointer land first: you see where it is going, then it acts. Taking control during the flight cancels the action.
      const lead = intent.x === undefined ? 0 : this.o.leadMs ?? 450;
      if (lead > 0) { await new Promise((r) => setTimeout(r, lead)); if (this.holds.has(thread)) throw new ToolError("The user has taken control. Wait until they hand it back."); if (!this.active(thread)) throw new ToolError("The lease ended before the action ran."); }
    } catch (e) { this.o.onIntent?.(thread, { ...intent, phase: "refused" }); throw e; }
    const before = await this.thumb(thread, l.win, "before");
    let ok = true, error: string | undefined;
    try { await this.run(l, a); } catch (e) { ok = false; error = e instanceof Error ? e.message : String(e); }
    if (this.o.settleMs ?? 250) await new Promise((r) => setTimeout(r, this.o.settleMs ?? 250));
    const win = (await this.backend.listWindows().catch(() => [])).find((w) => w.id === l.win.id) ?? l.win;
    const after = await this.thumb(thread, win, "after", before?.n);
    this.log(thread, l.win, a, before?.ref ?? null, after?.ref ?? null, ok, error, what);
    this.o.onIntent?.(thread, { ...intent, phase: ok ? "done" : "refused" });
    if (!ok) throw new ToolError(error ?? "That failed.");
    return what;
  }

  /** The pointer's target: where the agent will act, as a screen point (never guessed from a fixed width), and a short label. */
  private intentOf(l: Lease, a: Action): ComputerIntent {
    const id = `i${++this.intents}`;
    const window = { app: l.win.app, x: l.win.x, y: l.win.y, w: l.win.w, h: l.win.h };
    if (a.kind === "click" || a.kind === "scroll") {
      const shot = l.shot ?? shotOf(l.win, l.win.w / l.scale, l.scale);
      const p = pictureToScreen(l.win, shot, a.x, a.y);
      const node = this.nodeAt(l, a.x, a.y);
      const verb = a.kind === "scroll" ? "scroll" : a.click === "double" ? "double-click" : a.click === "right" ? "right-click" : "click";
      const kind = a.kind === "scroll" ? "scroll" : a.click === "click" ? "click" : a.click;
      return { id, phase: "pending", kind, label: intentLabel(verb, node?.secure ? "password field" : node?.name), ...(p ? { x: p.x, y: p.y } : {}), picture: { x: a.x, y: a.y }, window, shot };
    }
    return { id, phase: "pending", kind: a.kind, label: intentLabel(a.kind === "type" ? "type" : a.kind === "key" ? `press ${[...a.mods, a.key].join("+")}` : "open"), window };
  }

  private async run(l: Lease, a: Action) {
    const g = (px: number, py: number) => ({ x: l.win.x + px * l.scale, y: l.win.y + py * l.scale });
    switch (a.kind) {
      case "click": { const p = g(a.x, a.y); await this.backend.click(p.x, p.y, a.click); l.botPointer = { x: pt(p.x), y: pt(p.y) }; break; }
      case "scroll": { const p = g(a.x, a.y); await this.backend.scroll(p.x, p.y, a.dx, a.dy); l.botPointer = { x: pt(p.x), y: pt(p.y) }; break; }
      case "type": await this.backend.type(a.text); break;
      case "key": await this.backend.key(a.key, a.mods); break;
      case "open": break;
    }
  }

  /** Every refusal that needs no question to the user. Runs before the card and again after it. */
  private async guard(thread: string, l: Lease, a: Action) {
    if (this.holds.has(thread)) throw new ToolError("The user has taken control. Wait until they hand it back, then take a new screenshot.");
    const win = await this.fresh(l);
    // The user touched the mouse since the agent last moved it: that is taking control, not an accident to click over.
    if (l.botPointer) {
      const p = await this.backend.pointer().catch(() => null);
      if (p && (Math.abs(p.x - l.botPointer.x) > 4 || Math.abs(p.y - l.botPointer.y) > 4)) { this.takeControl(thread); throw new ToolError("The user moved the mouse, so they have taken control. Wait until they hand it back."); }
    }
    const order = await this.backend.listWindows();
    if (a.kind === "click" || a.kind === "scroll") {
      if (a.x < 0 || a.y < 0 || a.x * l.scale > win.w || a.y * l.scale > win.h) throw new ToolError("That point is outside the window you were given.");
      const gx = win.x + a.x * l.scale, gy = win.y + a.y * l.scale;
      const top = order.find((w) => gx >= w.x && gx < w.x + w.w && gy >= w.y && gy < w.y + w.h);
      if (!top || top.id !== win.id) throw new ToolError(`Another window (${top?.app ?? "unknown"}) is covering that point. Bring ${win.app} to the front and take a new screenshot.`);
    } else {
      const front = order[0];
      if (!front || front.app !== win.app) throw new ToolError(`${front?.app ?? "Another app"} is in front, not ${win.app}. Nothing was typed or pressed.`);
      if (a.kind === "type" && (await this.backend.focusedIsSecure())) throw new ToolError("The focused field is a password box. I never type into those.");
    }
  }

  /** Your answer, on a card of its own. A step allowance (5 steps, 2 minutes) stands in for the card, never for a refusal rule. */
  private async consent(ctx: ToolCtx, title: string, detail: string) {
    const thread = ctx.thread;
    const al = this.allowance.get(thread);
    if (al && al.until > this.now() && al.left > 0) { al.left--; return; }
    this.allowance.delete(thread);
    const q = { title, detail, extra: { id: "batch", label: `Allow the next ${BATCH_STEPS} steps for ${BATCH_MS / 60_000} minutes` } };
    const ans = ctx.askChoice ? await ctx.askChoice(q) : (await ctx.ask({ title, detail })) ? "once" : null;
    if (ans === null) throw new ToolError("The user did not allow that step.");
    if (this.holds.has(thread)) throw new ToolError("The user has taken control. Wait until they hand it back.");
    if (ans === "batch") this.allowance.set(thread, { left: BATCH_STEPS - 1, until: this.now() + BATCH_MS });
  }

  // ---- the log --------------------------------------------------------------------------------------------------------------
  private async thumb(thread: string, win: WindowInfo, tag: "before" | "after", n?: number): Promise<{ ref: string; n: number } | null> {
    if (!this.o.logDir) return null;
    try {
      const shot = await this.backend.screenshot(win, THUMB_WIDTH);
      const num = n ?? ++this.seq;
      const rel = join("computer-log", safe(thread), `${String(num).padStart(4, "0")}-${tag}.png`);
      const file = join(this.o.logDir, rel);
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
      writeFileSync(file, shot.png, { mode: 0o600 });
      return { ref: rel, n: num };
    } catch { return null; }
  }
  private log(thread: string, win: WindowInfo | undefined, a: Action, before: string | null, after: string | null, ok: boolean, error?: string, what?: string) {
    const e: ActionLog = { n: ++this.logged, at: new Date(this.now()).toISOString(), thread, app: win?.app ?? (a.kind === "open" ? a.name : ""), window: win?.title ?? "", what: what ?? this.describe(thread, a), before, after, ok, ...(error ? { error: error.slice(0, 200) } : {}) };
    if (this.o.logDir) { try { mkdirSync(join(this.o.logDir, "computer-log"), { recursive: true, mode: 0o700 }); appendFileSync(join(this.o.logDir, "computer-log", "actions.jsonl"), JSON.stringify(e) + "\n", { mode: 0o600 }); } catch { /* the log is best effort */ } }
    this.o.onLog?.(e);
  }
}

export function computerTools(d: { computer: Computer }): ToolDef[] {
  const c = d.computer;
  const MAX = 20_000;
  return [
    {
      name: "computer_windows", reach: "computer",
      description: "List the windows the user has open (id, app, title). Start here. The user is asked once. Apps on the blocked list never appear. Use browser_* for web pages and your own tools for files: use the Mac only when nothing else can do it.",
      props: {},
      async run(_a, ctx) {
        if (!c.listingAllowed(ctx.thread)) {
          if (!(await ctx.ask({ title: "Let the agent see which windows are open", detail: "Only app names and window titles. It sees no pictures until you pick a window." }))) throw new ToolError("The user did not allow listing windows.");
          c.allowListing(ctx.thread);
        }
        const ws = await c.windows();
        return { text: ws.length ? ws.map((w) => `${w.id}: ${w.app} - ${w.title || "untitled"}`).join("\n") : "No windows are open that you may use." };
      },
    },
    {
      name: "computer_screenshot", reach: "computer",
      description: "Look at ONE window (never the whole screen), plus a list of its buttons and fields with positions. Pass the window id from computer_windows; the user is asked to lend that window for five minutes. Coordinates you give to computer_click are in this picture's pixels. Take a new one after every action.",
      props: { window: { type: "number", description: "Window id from computer_windows. Omit to look at the window already lent." } },
      async run(a, ctx) {
        const id = num(a, "window", 0, 2 ** 31);
        const cur = c.window(ctx.thread);
        if (id !== undefined && (!cur || cur.id !== id)) {
          const win = (await c.windows()).find((w) => w.id === id);
          if (!win) throw new ToolError("There is no such window (or it is not one you may use). Call computer_windows.");
          if (!(await ctx.ask({ title: `Let the agent use ${win.app} - ${win.title || "untitled"} for 5 minutes`, detail: "It sees only this window. It will ask before every click, key or typed word. Esc or Stop ends it at once." }))) throw new ToolError("The user did not allow that window.");
          c.start(ctx.thread, win);
          ctx.note("computer", "Mac lease started", `${win.app}, 5 minutes`);
        } else if (!cur) throw new ToolError("No window is lent. Call computer_windows, then computer_screenshot with a window id.");
        const s = await c.look(ctx.thread);
        return { text: s.text, image: { mime: "image/png", data: s.png.toString("base64") } };
      },
    },
    {
      name: "computer_click", reach: "computer", description: "Click at a point of the last screenshot. The user is asked first, every time.",
      props: { x: { type: "number", description: "x in screenshot pixels." }, y: { type: "number", description: "y in screenshot pixels." }, kind: { type: "string", description: "click, double or right. Default click.", enum: ["click", "double", "right"] } }, required: ["x", "y"],
      async run(a, ctx) {
        const x = num(a, "x", 0, MAX), y = num(a, "y", 0, MAX);
        if (x === undefined || y === undefined) throw new ToolError("x and y are required.");
        const k = str(a, "kind", 8);
        const text = await c.perform(ctx, { kind: "click", x, y, click: k === "double" || k === "right" ? k : "click" });
        return { text: `Done: ${text}. Take a screenshot to see the result.` };
      },
    },
    {
      name: "computer_type", reach: "computer", description: "Type text into the focused field. The user is asked first. Never works in password boxes.",
      props: { text: { type: "string", description: "Text to type." } }, required: ["text"],
      async run(a, ctx) { return { text: `Done: ${await c.perform(ctx, { kind: "type", text: need(a, "text", 2000) })}.` }; },
    },
    {
      name: "computer_key", reach: "computer", description: "Press a key, e.g. return, tab, escape, left, or a letter with modifiers (cmd, shift, option, ctrl). The user is asked first.",
      props: { key: { type: "string", description: "Key name or one character." }, modifiers: { type: "string", description: "Comma-separated modifiers, e.g. cmd,shift." } }, required: ["key"],
      async run(a, ctx) {
        const mods = (str(a, "modifiers", 60) ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        return { text: `Done: ${await c.perform(ctx, { kind: "key", key: need(a, "key", 20), mods })}.` };
      },
    },
    {
      name: "computer_scroll", reach: "computer", description: "Scroll at a point of the last screenshot. Positive dy scrolls down. The user is asked first.",
      props: { x: { type: "number", description: "x in screenshot pixels." }, y: { type: "number", description: "y in screenshot pixels." }, dy: { type: "number", description: "Lines down (negative: up)." }, dx: { type: "number", description: "Lines right." } }, required: ["x", "y"],
      async run(a, ctx) {
        const x = num(a, "x", 0, MAX), y = num(a, "y", 0, MAX);
        if (x === undefined || y === undefined) throw new ToolError("x and y are required.");
        return { text: `Done: ${await c.perform(ctx, { kind: "scroll", x, y, dx: num(a, "dx", -50, 50) ?? 0, dy: num(a, "dy", -50, 50) ?? 0 })}.` };
      },
    },
    {
      name: "computer_open_app", reach: "computer", description: "Open or bring forward an app by name, e.g. \"Notes\". The user is asked first. Then call computer_windows.",
      props: { name: { type: "string", description: "App name." } }, required: ["name"],
      async run(a, ctx) { return { text: await c.perform(ctx, { kind: "open", name: need(a, "name", 80) }) }; },
    },
  ];
}
