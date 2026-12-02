// The Mac itself: look at the screen, click, type, scroll, open an app. This is the sharpest reach, so it works only under a **lease**:
// you start it (a card that names the agent and the time), it ends by itself after ten minutes, and Stop or `computer.revoke` ends it at
// once. No lease, no control. Built on what macOS already ships (screencapture, sips, osascript with Core Graphics), so nothing is installed.
// The first use needs the Mac's Screen Recording and Accessibility permissions for the app running belayd; Belay never presses those
// prompts (docs/STATE.md). Live behaviour is UNVERIFIED until the owner grants them and runs it once.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolError, bool, need, num, str, type ToolCtx, type ToolDef } from "./host";

export interface ExecResult { code: number; stdout: string; stderr: string }
export type Exec = (cmd: string[]) => Promise<ExecResult>;
export const realExec: Exec = async (cmd) => {
  try {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const t = setTimeout(() => p.kill(), 20_000);
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(t);
    return { code, stdout, stderr };
  } catch (e) { return { code: 127, stdout: "", stderr: String(e) }; }
};

export const LEASE_MS = 10 * 60_000;
const MAX_SHOT_WIDTH = 1568;

/** US-keyboard virtual key codes for the keys an agent presses by name. */
const KEYS: Record<string, number> = { return: 36, enter: 36, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96 };
const MODS: Record<string, string> = { cmd: "command down", command: "command down", shift: "shift down", option: "option down", alt: "option down", ctrl: "control down", control: "control down" };

const JXA_POINT = (x: number, y: number, kind: "click" | "double" | "right") => `
ObjC.import('ApplicationServices');
const p = $.CGPointMake(${x}, ${y});
const btn = ${kind === "right" ? "$.kCGMouseButtonRight" : "$.kCGMouseButtonLeft"};
const down = ${kind === "right" ? "$.kCGEventRightMouseDown" : "$.kCGEventLeftMouseDown"}, up = ${kind === "right" ? "$.kCGEventRightMouseUp" : "$.kCGEventLeftMouseUp"};
function post(t, n) { const e = $.CGEventCreateMouseEvent(null, t, p, btn); $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, n); $.CGEventPost($.kCGHIDEventTap, e); }
post($.kCGEventMouseMoved, 0); delay(0.05);
post(down, 1); post(up, 1);
${kind === "double" ? "delay(0.05); post(down, 2); post(up, 2);" : ""}`;

export class Computer {
  private leases = new Map<string, { until: number; scale: number }>();
  constructor(private o: { exec?: Exec; now?: () => number; onChange?: (thread: string, active: boolean) => void } = {}) {}
  private exec(c: string[]) { return (this.o.exec ?? realExec)(c); }
  private now() { return (this.o.now ?? Date.now)(); }

  active(thread: string): boolean {
    const l = this.leases.get(thread);
    if (l && l.until > this.now()) return true;
    if (l) this.revoke(thread);
    return false;
  }
  start(thread: string) { this.leases.set(thread, { until: this.now() + LEASE_MS, scale: 1 }); this.o.onChange?.(thread, true); }
  revoke(thread?: string) {
    for (const t of thread ? [thread] : [...this.leases.keys()]) if (this.leases.delete(t)) this.o.onChange?.(t, false);
  }
  threads(): string[] { return [...this.leases.keys()].filter((t) => this.active(t)); }

  private scale(thread: string) { return this.leases.get(thread)?.scale ?? 1; }

  async screenshot(thread: string): Promise<{ data: string; width: number; scale: number }> {
    const dir = mkdtempSync(join(tmpdir(), "belay-shot-"));
    const file = join(dir, "s.png");
    try {
      const cap = await this.exec(["/usr/sbin/screencapture", "-x", "-t", "png", file]);
      if (cap.code !== 0) throw new ToolError("Could not capture the screen. Belay (or the app that runs it) needs Screen Recording permission in System Settings > Privacy & Security.");
      const size = await this.exec(["/usr/bin/osascript", "-l", "JavaScript", "-e", "ObjC.import('AppKit'); const f = $.NSScreen.mainScreen.frame; Math.round(f.size.width) + 'x' + Math.round(f.size.height)"]);
      const logicalW = Number(/^(\d+)x/.exec(size.stdout.trim())?.[1] ?? 0) || MAX_SHOT_WIDTH;
      const width = Math.min(logicalW, MAX_SHOT_WIDTH);
      await this.exec(["/usr/bin/sips", "--resampleWidth", String(width), file]);
      const scale = logicalW / width;
      const l = this.leases.get(thread);
      if (l) l.scale = scale;
      return { data: readFileSync(file).toString("base64"), width, scale };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  private async osa(script: string, lang: "AppleScript" | "JavaScript" = "AppleScript") {
    const r = await this.exec(["/usr/bin/osascript", "-l", lang, "-e", script]);
    if (r.code !== 0) {
      const err = r.stderr.trim();
      if (/not allowed|assistive|1002|accessib/i.test(err)) throw new ToolError("macOS blocked that. Belay (or the app that runs it) needs Accessibility permission in System Settings > Privacy & Security.");
      throw new ToolError(`That failed: ${err.slice(0, 200)}`);
    }
    return r.stdout.trim();
  }

  click(thread: string, x: number, y: number, kind: "click" | "double" | "right") {
    const s = this.scale(thread);
    return this.osa(JXA_POINT(Math.round(x * s), Math.round(y * s), kind), "JavaScript");
  }
  async type(text: string) {
    for (const [i, line] of text.split("\n").entries()) {
      if (i > 0) await this.osa(`tell application "System Events" to key code 36`);
      if (line) await this.osa(`tell application "System Events" to keystroke ${JSON.stringify(line)}`);
    }
  }
  key(key: string, mods: string[]) {
    const k = key.toLowerCase();
    const using = mods.map((m) => MODS[m.toLowerCase()]).filter(Boolean);
    if (mods.length !== using.length) throw new ToolError("Modifiers can be cmd, shift, option, ctrl.");
    const u = using.length ? ` using {${using.join(", ")}}` : "";
    const code = KEYS[k];
    return this.osa(`tell application "System Events" to ${code !== undefined ? `key code ${code}` : k.length === 1 ? `keystroke ${JSON.stringify(k)}` : (() => { throw new ToolError(`I don't know the key "${key}".`); })()}${u}`);
  }
  scroll(dx: number, dy: number) {
    return this.osa(`ObjC.import('ApplicationServices'); const e = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${Math.round(-dy)}, ${Math.round(-dx)}); $.CGEventPost($.kCGHIDEventTap, e);`, "JavaScript");
  }
  openApp(name: string) { return this.exec(["/usr/bin/open", "-a", name]).then((r) => { if (r.code !== 0) throw new ToolError(`There is no app called ${name}.`); }); }
  apps() { return this.osa(`tell application "System Events" to get name of every application process whose background only is false`); }
}

export function computerTools(d: { computer: Computer }): ToolDef[] {
  const c = d.computer;
  /** Every action first checks the lease. The first one asks for it. */
  const lease = async (ctx: ToolCtx) => {
    if (c.active(ctx.thread)) return;
    const ok = await ctx.ask({ title: "Let the agent use your Mac for 10 minutes", detail: "It can look at the screen, click and type. Stop ends it at once.", grant: "computer", always: true });
    if (!ok) throw new ToolError("The user did not allow using the Mac.");
    c.start(ctx.thread);
    ctx.note("computer", "Mac lease started", "10 minutes");
  };
  const act = (ctx: ToolCtx, what: string) => ctx.note("computer", what);
  return [
    {
      name: "computer_screenshot", reach: "computer",
      description: "Look at the whole screen. Coordinates you give to computer_click are in this picture's pixels. Needs the user's one-time OK for a 10-minute lease. Use browser_* for web pages and your own tools for files: use the Mac only when nothing else can do it.",
      props: {},
      async run(_a, ctx) {
        await lease(ctx);
        const s = await c.screenshot(ctx.thread);
        return { text: `Screen, ${s.width} px wide.`, image: { mime: "image/png", data: s.data } };
      },
    },
    {
      name: "computer_click", reach: "computer", description: "Click at a point of the last screenshot.",
      props: { x: { type: "number", description: "x in screenshot pixels." }, y: { type: "number", description: "y in screenshot pixels." }, kind: { type: "string", description: "click, double or right. Default click.", enum: ["click", "double", "right"] } }, required: ["x", "y"],
      async run(a, ctx) {
        await lease(ctx);
        const x = num(a, "x", 0, 20_000), y = num(a, "y", 0, 20_000);
        if (x === undefined || y === undefined) throw new ToolError("x and y are required.");
        const kind = (str(a, "kind", 8) as "click" | "double" | "right") ?? "click";
        await c.click(ctx.thread, x, y, ["click", "double", "right"].includes(kind) ? kind : "click");
        act(ctx, `Clicked ${x}, ${y}`);
        return { text: "Clicked. Take a screenshot to see the result." };
      },
    },
    {
      name: "computer_type", reach: "computer", description: "Type text into the focused field of the focused app.",
      props: { text: { type: "string", description: "Text to type." } }, required: ["text"],
      async run(a, ctx) { await lease(ctx); await c.type(need(a, "text", 2000)); act(ctx, "Typed"); return { text: "Typed." }; },
    },
    {
      name: "computer_key", reach: "computer", description: "Press a key, e.g. return, tab, escape, left, or a letter with modifiers (cmd, shift, option, ctrl).",
      props: { key: { type: "string", description: "Key name or one character." }, modifiers: { type: "string", description: "Comma-separated modifiers, e.g. cmd,shift." } }, required: ["key"],
      async run(a, ctx) { await lease(ctx); await c.key(need(a, "key", 20), (str(a, "modifiers", 60) ?? "").split(",").map((s) => s.trim()).filter(Boolean)); act(ctx, `Pressed ${a.key}`); return { text: "Pressed." }; },
    },
    {
      name: "computer_scroll", reach: "computer", description: "Scroll the window under the pointer. Positive dy scrolls down.",
      props: { dy: { type: "number", description: "Lines down (negative: up)." }, dx: { type: "number", description: "Lines right." } },
      async run(a, ctx) { await lease(ctx); await c.scroll(num(a, "dx", -50, 50) ?? 0, num(a, "dy", -50, 50) ?? 0); return { text: "Scrolled." }; },
    },
    {
      name: "computer_open_app", reach: "computer", description: "Open or bring forward an app by name, e.g. \"Notes\".",
      props: { name: { type: "string", description: "App name." } }, required: ["name"],
      async run(a, ctx) { await lease(ctx); await c.openApp(need(a, "name", 80)); act(ctx, `Opened ${a.name}`); return { text: "Opened." }; },
    },
    {
      name: "computer_apps", reach: "computer", description: "List the apps that are open.", props: {},
      async run(_a, ctx) { await lease(ctx); return { text: await c.apps() }; },
    },
  ];
}
