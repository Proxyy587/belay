// The one small interface the computer tool talks to (T-20, ADR 0045). Callers never touch the OS: they ask a ComputerBackend to list windows,
// take a picture of ONE window, read its accessibility text, click, type, press a key or scroll. The macOS backend below is the only place
// that knows about osascript, screencapture and sips. A Windows or Linux backend (T-32) implements the same interface and nothing above changes.
// Built on what macOS ships, so nothing is installed. Live behaviour needs the Mac's Screen Recording and Accessibility permissions for the
// app that runs belayd; Belay never presses those prompts.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ToolError } from "../tools/host";

export interface ExecResult { code: number; stdout: string; stderr: string }
export type Exec = (cmd: string[], timeoutMs?: number) => Promise<ExecResult>;
export const realExec: Exec = async (cmd, timeoutMs = 20_000) => {
  try {
    const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
    const t = setTimeout(() => p.kill(), timeoutMs);
    const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    clearTimeout(t);
    return { code, stdout, stderr };
  } catch (e) { return { code: 127, stdout: "", stderr: String(e) }; }
};

/** A window on screen. x, y, w, h are in screen points, in one global space that covers every monitor. */
export interface WindowInfo { id: number; app: string; pid: number; title: string; x: number; y: number; w: number; h: number }
/** One thing in a window's accessibility tree. Position is in screen points. */
export interface AxNode { role: string; name: string; x: number; y: number; w: number; h: number; secure?: boolean }
export type ClickKind = "click" | "double" | "right";

export interface ComputerBackend {
  /** Normal windows, frontmost first. */
  listWindows(): Promise<WindowInfo[]>;
  /** A picture of this window only (not the screen). `scale` is screen points per picture pixel. */
  screenshot(win: WindowInfo, maxWidth: number): Promise<{ png: Buffer; width: number; scale: number }>;
  /** Buttons, fields and text of this window. Time-limited; may come back short. */
  axNodes(win: WindowInfo): Promise<AxNode[]>;
  /** True when the focused field is a password box. Throws when it cannot tell, so callers fail closed. */
  focusedIsSecure(): Promise<boolean>;
  /** Where the pointer is, in screen points. */
  pointer(): Promise<{ x: number; y: number }>;
  /** Act at a screen point (the caller has already turned picture pixels into points). */
  click(x: number, y: number, kind: ClickKind): Promise<void>;
  type(text: string): Promise<void>;
  key(key: string, mods: string[]): Promise<void>;
  scroll(x: number, y: number, dx: number, dy: number): Promise<void>;
  openApp(name: string): Promise<void>;
}

/** US-keyboard virtual key codes for the keys an agent presses by name. */
const KEYS: Record<string, number> = { return: 36, enter: 36, tab: 48, space: 49, delete: 51, backspace: 51, escape: 53, esc: 53, left: 123, right: 124, down: 125, up: 126, home: 115, end: 119, pageup: 116, pagedown: 121, f1: 122, f2: 120, f3: 99, f4: 118, f5: 96 };
const MODS: Record<string, string> = { cmd: "command down", command: "command down", shift: "shift down", option: "option down", alt: "option down", ctrl: "control down", control: "control down" };

const JXA_CLICK = (x: number, y: number, kind: ClickKind) => `
ObjC.import('ApplicationServices');
const p = $.CGPointMake(${x}, ${y});
const btn = ${kind === "right" ? "$.kCGMouseButtonRight" : "$.kCGMouseButtonLeft"};
const down = ${kind === "right" ? "$.kCGEventRightMouseDown" : "$.kCGEventLeftMouseDown"}, up = ${kind === "right" ? "$.kCGEventRightMouseUp" : "$.kCGEventLeftMouseUp"};
function post(t, n) { const e = $.CGEventCreateMouseEvent(null, t, p, btn); $.CGEventSetIntegerValueField(e, $.kCGMouseEventClickState, n); $.CGEventPost($.kCGHIDEventTap, e); }
post($.kCGEventMouseMoved, 0); delay(0.05);
post(down, 1); post(up, 1);
${kind === "double" ? "delay(0.05); post(down, 2); post(up, 2);" : ""}`;

const JXA_WINDOWS = `
ObjC.import('CoreGraphics');
const a = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements, 0));
JSON.stringify(a.filter(w => w.kCGWindowLayer === 0 && w.kCGWindowBounds.Width > 40 && w.kCGWindowBounds.Height > 40).map(w => ({ id: w.kCGWindowNumber, app: w.kCGWindowOwnerName || '', pid: w.kCGWindowOwnerPID, title: w.kCGWindowName || '', x: w.kCGWindowBounds.X, y: w.kCGWindowBounds.Y, w: w.kCGWindowBounds.Width, h: w.kCGWindowBounds.Height })))`;

const JXA_POINTER = `ObjC.import('ApplicationServices'); const p = $.CGEventGetLocation($.CGEventCreate(null)); Math.round(p.x) + ',' + Math.round(p.y)`;

const JXA_SECURE = `
ObjC.import('ApplicationServices');
const sys = $.AXUIElementCreateSystemWide();
const r = Ref();
const err = $.AXUIElementCopyAttributeValue(sys, $('AXFocusedUIElement'), r);
if (err === -25205 || err === -25204) { 'unknown' }
else if (err !== 0 || !r[0]) { 'none' }
else { const s = Ref(); $.AXUIElementCopyAttributeValue(r[0], $('AXSubrole'), s); const v = s[0] ? ObjC.unwrap(s[0]) : ''; (v === 'AXSecureTextField') ? 'secure' : 'plain' }`;

/** Walks one window's accessibility tree through System Events: role, name and frame of buttons, fields and text, capped in size and depth. */
const JXA_AX = (pid: number, x: number, y: number, w: number, h: number) => `
const se = Application('System Events');
const proc = se.processes.whose({ unixId: ${pid} })[0];
const out = [];
let win = null;
for (const cand of proc.windows()) { try { const p = cand.position(), s = cand.size(); if (Math.abs(p[0] - ${x}) < 3 && Math.abs(p[1] - ${y}) < 3 && Math.abs(s[0] - ${w}) < 3) { win = cand; break; } } catch (e) {} }
if (!win) win = proc.windows[0];
const WANT = { AXButton: 1, AXTextField: 1, AXTextArea: 1, AXCheckBox: 1, AXRadioButton: 1, AXPopUpButton: 1, AXMenuButton: 1, AXLink: 1, AXStaticText: 1, AXTab: 1, AXComboBox: 1, AXSlider: 1, AXSecureTextField: 1 };
function walk(el, depth) {
  if (out.length >= 150 || depth > 7) return;
  let kids = []; try { kids = el.uiElements(); } catch (e) {}
  for (const k of kids) {
    if (out.length >= 150) return;
    try {
      const role = k.role(); const sub = (() => { try { return k.subrole(); } catch (e) { return ''; } })();
      if (WANT[role] || WANT[sub]) {
        const p = k.position(), s = k.size();
        let name = ''; try { name = k.title() || k.description() || ''; } catch (e) {}
        if (!name && role === 'AXStaticText') { try { name = String(k.value() || ''); } catch (e) {} }
        out.push({ role: role.replace('AX', ''), name: String(name).slice(0, 80), x: p[0], y: p[1], w: s[0], h: s[1], secure: sub === 'AXSecureTextField' || role === 'AXSecureTextField' });
      }
    } catch (e) {}
    walk(k, depth + 1);
  }
}
if (win) walk(win, 0);
JSON.stringify(out)`;

export function macBackend(exec: Exec = realExec): ComputerBackend {
  const osa = async (script: string, lang: "AppleScript" | "JavaScript" = "AppleScript", timeoutMs?: number) => {
    const r = await exec(["/usr/bin/osascript", "-l", lang, "-e", script], timeoutMs);
    if (r.code !== 0) {
      const err = r.stderr.trim();
      if (/not allowed|assistive|1002|accessib/i.test(err)) throw new ToolError("macOS blocked that. Belay (or the app that runs it) needs Accessibility permission in System Settings > Privacy & Security.");
      throw new ToolError(`That failed: ${err.slice(0, 200)}`);
    }
    return r.stdout.trim();
  };
  return {
    async listWindows() {
      try { return JSON.parse(await osa(JXA_WINDOWS, "JavaScript")) as WindowInfo[]; } catch (e) { if (e instanceof ToolError) throw e; return []; }
    },
    async screenshot(win, maxWidth) {
      const dir = mkdtempSync(join(tmpdir(), "belay-shot-"));
      const file = join(dir, "s.png");
      try {
        const cap = await exec(["/usr/sbin/screencapture", "-x", "-o", "-t", "png", "-l", String(win.id), file]);
        if (cap.code !== 0) throw new ToolError("Could not capture the window. Belay (or the app that runs it) needs Screen Recording permission in System Settings > Privacy & Security.");
        const px = async () => Number(/pixelWidth:\s*(\d+)/.exec((await exec(["/usr/bin/sips", "-g", "pixelWidth", file])).stdout)?.[1] ?? 0);
        let width = await px();
        if (width > maxWidth) { await exec(["/usr/bin/sips", "--resampleWidth", String(maxWidth), file]); width = await px() || maxWidth; }
        if (!width) width = Math.round(win.w);
        return { png: readFileSync(file), width, scale: win.w / width };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    },
    async axNodes(win) {
      try { return JSON.parse(await osa(JXA_AX(win.pid, win.x, win.y, win.w, win.h), "JavaScript", 8000)) as AxNode[]; } catch { return []; }
    },
    async focusedIsSecure() {
      const v = await osa(JXA_SECURE, "JavaScript", 5000);
      if (v === "secure") return true;
      if (v === "plain" || v === "none") return false;
      throw new ToolError("I could not tell whether the focused field is a password box, so I will not type.");
    },
    async pointer() {
      const [x, y] = (await osa(JXA_POINTER, "JavaScript")).split(",").map(Number);
      return { x: x ?? 0, y: y ?? 0 };
    },
    async click(x, y, kind) { await osa(JXA_CLICK(Math.round(x), Math.round(y), kind), "JavaScript"); },
    async type(text) {
      for (const [i, line] of text.split("\n").entries()) {
        if (i > 0) await osa(`tell application "System Events" to key code 36`);
        if (line) await osa(`tell application "System Events" to keystroke ${JSON.stringify(line)}`);
      }
    },
    async key(key, mods) {
      const k = key.toLowerCase();
      const using = mods.map((m) => MODS[m.toLowerCase()]).filter(Boolean);
      if (mods.length !== using.length) throw new ToolError("Modifiers can be cmd, shift, option, ctrl.");
      const code = KEYS[k];
      if (code === undefined && k.length !== 1) throw new ToolError(`I don't know the key "${key}".`);
      const u = using.length ? ` using {${using.join(", ")}}` : "";
      await osa(`tell application "System Events" to ${code !== undefined ? `key code ${code}` : `keystroke ${JSON.stringify(k)}`}${u}`);
    },
    async scroll(x, y, dx, dy) {
      await osa(`ObjC.import('ApplicationServices'); const m = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, $.CGPointMake(${Math.round(x)}, ${Math.round(y)}), 0); $.CGEventPost($.kCGHIDEventTap, m); delay(0.05); const e = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${Math.round(-dy)}, ${Math.round(-dx)}); $.CGEventPost($.kCGHIDEventTap, e);`, "JavaScript");
    },
    async openApp(name) {
      const r = await exec(["/usr/bin/open", "-a", name]);
      if (r.code !== 0) throw new ToolError(`There is no app called ${name}.`);
    },
  };
}

/** Windows and Linux backends arrive in T-32. Until then every call says so plainly. */
export function unsupportedBackend(platform: string): ComputerBackend {
  const no = async (): Promise<never> => { throw new ToolError(`Using the computer is not built for ${platform} yet.`); };
  return { listWindows: no, screenshot: no, axNodes: no, focusedIsSecure: no, pointer: no, click: no, type: no, key: no, scroll: no, openApp: no };
}

export function computerBackendFor(platform: string = process.platform, exec?: Exec): ComputerBackend {
  return platform === "darwin" ? macBackend(exec) : unsupportedBackend(platform);
}
