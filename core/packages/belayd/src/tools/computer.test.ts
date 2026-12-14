import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Computer, LEASE_MS, blockedFromFile, computerTools, type ActionLog } from "./computer";
import { ToolHost, type ToolCtx } from "./host";
import type { AxNode, ComputerBackend, WindowInfo } from "../platform/computer";
import { macBackend, unsupportedBackend } from "../platform/computer";

const TEXTEDIT: WindowInfo = { id: 11, app: "TextEdit", pid: 5, title: "Untitled", x: 100, y: 50, w: 800, h: 600 };
const MAIL: WindowInfo = { id: 22, app: "Mail", pid: 6, title: "Inbox", x: 1000, y: 0, w: 1000, h: 800 };
const TERM: WindowInfo = { id: 33, app: "Terminal", pid: 7, title: "zsh", x: 0, y: 0, w: 500, h: 500 };

function fakeBackend(init: { windows?: WindowInfo[]; nodes?: AxNode[] } = {}) {
  const calls: string[] = [];
  const st = { windows: init.windows ?? [TEXTEDIT, MAIL, TERM], nodes: init.nodes ?? [], secure: false, secureThrows: false, pointer: { x: 0, y: 0 }, shotFails: false };
  const b: ComputerBackend = {
    async listWindows() { return st.windows; },
    async screenshot(win, maxWidth) { if (st.shotFails) throw new Error("no permission"); calls.push(`shot:${win.id}:${maxWidth}`); return { png: Buffer.from("PNG"), width: Math.min(win.w, maxWidth), scale: win.w / Math.min(win.w, maxWidth) }; },
    async axNodes() { return st.nodes; },
    async focusedIsSecure() { if (st.secureThrows) throw new Error("cannot tell"); return st.secure; },
    async pointer() { return st.pointer; },
    async click(x, y, kind) { calls.push(`click:${Math.round(x)},${Math.round(y)}:${kind}`); st.pointer = { x: Math.round(x), y: Math.round(y) }; },
    async type(t) { calls.push(`type:${t}`); },
    async key(k, m) { calls.push(`key:${[...m, k].join("+")}`); },
    async scroll(x, y, dx, dy) { calls.push(`scroll:${Math.round(x)},${Math.round(y)}:${dx},${dy}`); st.pointer = { x: Math.round(x), y: Math.round(y) }; },
    async openApp(n) { calls.push(`open:${n}`); },
  };
  return { b, calls, st };
}

const mk = (o: { logDir?: string; nodes?: AxNode[]; windows?: WindowInfo[] } = {}) => {
  const f = fakeBackend(o);
  let t = 1000;
  const timers: { fn: () => void; at: number; live: boolean }[] = [];
  const changes: string[] = [];
  const logs: ActionLog[] = [];
  const intents: { phase: string; kind: string; label: string; x?: number; y?: number; shot?: { width: number; height: number; scale: number }; at: number; seen: string[] }[] = [];
  const comp = new Computer({
    backend: f.b, now: () => t, settleMs: 0, leadMs: 0, logDir: o.logDir, blocked: () => ["terminal", "system settings"],
    schedule: (fn, ms) => { const e = { fn, at: t + ms, live: true }; timers.push(e); return () => { e.live = false; }; },
    onChange: (th, on, why) => changes.push(`${th}:${on}${why ? `:${why}` : ""}`), onLog: (e) => logs.push(e),
    onIntent: (_t, i) => intents.push({ ...i, at: t, seen: [...f.calls] }),
  });
  const host = new ToolHost({ computer: true });
  host.add(...computerTools({ computer: comp }));
  const cards: { title: string; detail?: string; extra?: string }[] = [];
  const answers: (string | null)[] = [];
  const ctx = (): ToolCtx => ({
    thread: "ws-aaaaaa", engine: "claude", note: () => {},
    ask: async (q) => { cards.push({ title: q.title, detail: q.detail }); const a = answers.shift(); return a !== null && a !== undefined; },
    askChoice: async (q) => { cards.push({ title: q.title, detail: q.detail, extra: q.extra?.label }); return answers.length ? answers.shift()! : null; },
  });
  const tick = (ms: number) => { t += ms; for (const e of timers) if (e.live && e.at <= t) { e.live = false; e.fn(); } };
  const call = (name: string, a: object = {}) => host.call(name, a, ctx());
  /** Leases TextEdit: windows listing + window card both allowed. */
  const lease = async (win = TEXTEDIT) => { answers.push("once", "once"); await call("computer_windows"); const r = await call("computer_screenshot", { window: win.id }); cards.length = 0; return r; };
  return { ...f, intents, comp, host, cards, answers, ctx, tick, call, lease, changes, logs };
};

describe("computer lease", () => {
  test("nothing works without a lease; a refused card runs nothing", async () => {
    const m = mk();
    expect((await m.call("computer_click", { x: 5, y: 5 })).error).toBe(true);
    m.answers.push(null);
    expect((await m.call("computer_windows")).error).toBe(true);
    m.answers.push("once", null);
    await m.call("computer_windows");
    expect((await m.call("computer_screenshot", { window: 11 })).error).toBe(true);
    expect(m.calls).toHaveLength(0);
    expect(m.comp.active("ws-aaaaaa")).toBe(false);
  });
  test("a screenshot shows the one window, never the screen, and names controls in picture pixels", async () => {
    const m = mk({ nodes: [{ role: "Button", name: "Send", x: 300, y: 150, w: 80, h: 40 }, { role: "TextField", name: "Password", x: 300, y: 250, w: 100, h: 20, secure: true }] });
    m.answers.push("once", "once");
    await m.call("computer_windows");
    const r = await m.call("computer_screenshot", { window: 11 });
    expect(r.error).toBe(false);
    expect(m.calls).toEqual(["shot:11:1280"]);
    expect(r.result.image?.data).toBe(Buffer.from("PNG").toString("base64"));
    expect(r.result.text).toContain('button "Send" at 200,100');
    expect(r.result.text).toContain("password, never typed into");
    expect(m.cards[1]!.title).toBe("Let the agent use TextEdit - Untitled for 5 minutes");
  });
  test("the lease ends on its own after five minutes and the app is told", async () => {
    const m = mk();
    await m.lease();
    expect(m.comp.active("ws-aaaaaa")).toBe(true);
    m.tick(LEASE_MS - 1);
    expect(m.comp.active("ws-aaaaaa")).toBe(true);
    m.tick(2);
    expect(m.comp.active("ws-aaaaaa")).toBe(false);
    expect(m.changes).toEqual(["ws-aaaaaa:true", "ws-aaaaaa:false:The lease ran out"]);
    expect((await m.call("computer_key", { key: "return" })).error).toBe(true);
    expect(m.calls.filter((c) => c.startsWith("key"))).toHaveLength(0);
  });
  test("revoke (Esc, Stop, archive, quit) ends it at once and drops the step allowance", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("batch");
    await m.call("computer_key", { key: "tab" });
    m.comp.revoke("ws-aaaaaa");
    expect(m.comp.active("ws-aaaaaa")).toBe(false);
    expect(m.changes.at(-1)).toBe("ws-aaaaaa:false:Stopped");
    await m.lease();
    m.cards.length = 0; // a new lease starts with no allowance left over
    m.answers.push("once");
    await m.call("computer_key", { key: "tab" });
    expect(m.cards).toHaveLength(1);
  });
  test("a blocked app is never listed, never lent", async () => {
    const m = mk();
    m.answers.push("once");
    const r = await m.call("computer_windows");
    expect(r.result.text).toContain("TextEdit");
    expect(r.result.text).not.toContain("Terminal");
    expect((await m.call("computer_screenshot", { window: 33 })).error).toBe(true);
    expect((await m.call("computer_open_app", { name: "System Settings" })).error).toBe(true);
    expect(m.cards).toHaveLength(1);
  });
});

describe("step by step consent", () => {
  test("every action raises its own card that says exactly what will happen, and refusal runs nothing", async () => {
    const m = mk({ nodes: [{ role: "Button", name: "Send", x: 300, y: 150, w: 80, h: 40 }] });
    m.answers.push("once", "once");
    await m.call("computer_windows"); await m.call("computer_screenshot", { window: 11 }); m.cards.length = 0;
    m.answers.push(null);
    const r = await m.call("computer_click", { x: 220, y: 120 });
    expect(r.error).toBe(true);
    expect(m.cards[0]!.title).toBe('Click the "Send" button in TextEdit at (220, 120)');
    expect(m.cards[0]!.extra).toBe("Allow the next 5 steps for 2 minutes");
    expect(m.calls.filter((c) => c.startsWith("click"))).toHaveLength(0);
    m.answers.push("once");
    expect((await m.call("computer_click", { x: 220, y: 120 })).error).toBe(false);
    m.answers.push("once"); await m.call("computer_type", { text: "hello" });
    m.answers.push("once"); await m.call("computer_key", { key: "s", modifiers: "cmd" });
    m.answers.push("once"); await m.call("computer_scroll", { x: 10, y: 10, dy: 3 });
    expect(m.cards.map((c) => c.title).slice(2)).toEqual(['Type "hello" in TextEdit', "Press cmd+s in TextEdit", "Scroll down 3 lines in TextEdit at (10, 10)"]);
    expect(m.cards).toHaveLength(5);
  });
  test("a picture pixel becomes a screen point inside the chosen window", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("once");
    await m.call("computer_click", { x: 400, y: 300 }); // window is 800 wide at 1280 max: scale 1
    expect(m.calls.at(-1)).toBe("click:500,350:click");
  });
  test("Allow the next 5 steps: five steps ride one card, the sixth asks again", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("batch");
    for (let i = 0; i < 5; i++) expect((await m.call("computer_key", { key: "tab" })).error).toBe(false);
    expect(m.cards).toHaveLength(1);
    m.answers.push("once");
    await m.call("computer_key", { key: "tab" });
    expect(m.cards).toHaveLength(2);
  });
  test("the allowance ends after two minutes", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("batch");
    await m.call("computer_key", { key: "tab" });
    m.tick(2 * 60_000 + 1);
    m.answers.push("once");
    await m.call("computer_key", { key: "tab" });
    expect(m.cards).toHaveLength(2);
  });
  test("an unanswered or timed-out card is a refusal (fail closed)", async () => {
    const m = mk();
    await m.lease();
    const r = await m.call("computer_type", { text: "x" }); // no answer queued: the host answers null
    expect(r.error).toBe(true);
    expect(m.calls.filter((c) => c.startsWith("type"))).toHaveLength(0);
  });
  test("a host that cannot offer the extra choice still asks with a plain card", async () => {
    const m = mk();
    await m.lease();
    const ctx = { ...m.ctx(), askChoice: undefined };
    let asked = 0;
    ctx.ask = async () => { asked++; return true; };
    const r = await m.host.call("computer_key", { key: "tab" }, ctx);
    expect(r.error).toBe(false);
    expect(asked).toBe(1);
  });
});

describe("take control and hand back", () => {
  test("while you hold control every action is refused without a card; hand back and it carries on", async () => {
    const m = mk();
    await m.lease();
    m.comp.takeControl("ws-aaaaaa");
    const r = await m.call("computer_key", { key: "tab" });
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("taken control");
    expect(m.cards).toHaveLength(0);
    await m.comp.handBack("ws-aaaaaa");
    m.answers.push("once");
    expect((await m.call("computer_key", { key: "tab" })).error).toBe(false);
  });
  test("taking control while a card waits cancels the action even if you then allow it", async () => {
    const m = mk();
    await m.lease();
    const ctx = m.ctx();
    ctx.askChoice = async () => { m.comp.takeControl("ws-aaaaaa"); return "once"; };
    const r = await m.host.call("computer_key", { key: "tab" }, ctx);
    expect(r.error).toBe(true);
    expect(m.calls.filter((c) => c.startsWith("key"))).toHaveLength(0);
  });
  test("moving the mouse yourself is taking control", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("once");
    await m.call("computer_click", { x: 10, y: 10 });
    m.st.pointer = { x: 700, y: 400 }; // the user's hand
    m.answers.push("once");
    const r = await m.call("computer_click", { x: 20, y: 20 });
    expect(r.error).toBe(true);
    expect(m.comp.holding("ws-aaaaaa")).toBe(true);
    expect(m.calls.filter((c) => c.startsWith("click"))).toHaveLength(1);
    await m.comp.handBack("ws-aaaaaa");
    m.answers.push("once");
    expect((await m.call("computer_click", { x: 20, y: 20 })).error).toBe(false);
  });
  test("taking control drops a step allowance", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("batch"); await m.call("computer_key", { key: "tab" });
    m.comp.takeControl("ws-aaaaaa"); await m.comp.handBack("ws-aaaaaa");
    m.cards.length = 0; m.answers.push("once");
    await m.call("computer_key", { key: "tab" });
    expect(m.cards).toHaveLength(1);
  });
});

describe("safety checks", () => {
  test("never types into a password box, before or after the card", async () => {
    const m = mk();
    await m.lease();
    m.st.secure = true;
    m.answers.push("once");
    const r = await m.call("computer_type", { text: "hunter2" });
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("password");
    expect(m.cards).toHaveLength(0);
    m.st.secure = false;
    const ctx = m.ctx();
    ctx.askChoice = async () => { m.st.secure = true; return "once"; };
    expect((await m.host.call("computer_type", { text: "hunter2" }, ctx)).error).toBe(true);
    expect(m.calls.filter((c) => c.startsWith("type"))).toHaveLength(0);
  });
  test("if it cannot tell whether the field is a password box it refuses", async () => {
    const m = mk();
    await m.lease();
    m.st.secureThrows = true;
    expect((await m.call("computer_type", { text: "x" })).error).toBe(true);
    expect(m.calls.filter((c) => c.startsWith("type"))).toHaveLength(0);
  });
  test("keys and typing go nowhere if another app is in front", async () => {
    const m = mk();
    await m.lease();
    m.st.windows = [MAIL, TEXTEDIT, TERM];
    const r = await m.call("computer_key", { key: "return" });
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("Mail is in front");
  });
  test("clicks outside the window or under another window are refused", async () => {
    const m = mk();
    await m.lease();
    expect((await m.call("computer_click", { x: 5000, y: 5 })).error).toBe(true);
    m.st.windows = [{ ...MAIL, x: 100, y: 50 }, TEXTEDIT];
    const r = await m.call("computer_click", { x: 10, y: 10 });
    expect(r.error).toBe(true);
    expect(r.result.text).toContain("Another window (Mail)");
    expect(m.calls.filter((c) => c.startsWith("click"))).toHaveLength(0);
  });
  test("a window on a second monitor (negative or far coordinates) maps correctly", async () => {
    const left: WindowInfo = { id: 44, app: "Notes", pid: 9, title: "n", x: -1500, y: 200, w: 1000, h: 700 };
    const m = mk({ windows: [left, TEXTEDIT] });
    await m.lease(left);
    m.answers.push("once");
    await m.call("computer_click", { x: 100, y: 100 });
    expect(m.calls.at(-1)).toBe("click:-1400,300:click");
  });
  test("the window closing under the lease stops everything", async () => {
    const m = mk();
    await m.lease();
    m.st.windows = [MAIL];
    expect((await m.call("computer_key", { key: "tab" })).error).toBe(true);
  });
  test("opening an app asks first and blocked apps are refused without asking", async () => {
    const m = mk();
    m.answers.push("once");
    const r = await m.call("computer_open_app", { name: "TextEdit" });
    expect(r.error).toBe(false);
    expect(m.cards[0]!.title).toBe("Open the app TextEdit");
    expect(m.calls).toEqual(["open:TextEdit"]);
    m.answers.push(null);
    expect((await m.call("computer_open_app", { name: "Notes" })).error).toBe(true);
  });
});

describe("the log", () => {
  test("every action writes a before and after picture and a log line, and tells the app", async () => {
    const dir = mkdtempSync(join(tmpdir(), "belay-clog-"));
    try {
      const m = mk({ logDir: dir });
      await m.lease();
      m.answers.push("once");
      await m.call("computer_type", { text: "hello" });
      expect(m.logs).toHaveLength(1);
      const e = m.logs[0]!;
      expect(e.what).toBe('Type "hello" in TextEdit');
      expect(e.ok).toBe(true);
      expect(e.before).toMatch(/^computer-log\/ws-aaaaaa\/0001-before\.png$/);
      expect(e.after).toMatch(/^computer-log\/ws-aaaaaa\/0001-after\.png$/);
      expect(existsSync(join(dir, e.before!))).toBe(true);
      expect(existsSync(join(dir, e.after!))).toBe(true);
      expect(m.calls.filter((c) => c.startsWith("shot")).at(-1)).toBe("shot:11:480");
      const lines = readFileSync(join(dir, "computer-log", "actions.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      expect(lines[0].what).toBe(e.what);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  test("a failed action is logged as failed; a refused card is not an action", async () => {
    const m = mk();
    await m.lease();
    m.b.type = async () => { throw new Error("boom"); };
    m.answers.push("once");
    expect((await m.call("computer_type", { text: "x" })).error).toBe(true);
    expect(m.logs[0]!.ok).toBe(false);
    m.answers.push(null);
    await m.call("computer_key", { key: "tab" });
    expect(m.logs).toHaveLength(1);
  });
  test("a screenshot failure in the log does not stop a user-approved action", async () => {
    const dir = mkdtempSync(join(tmpdir(), "belay-clog-"));
    try {
      const m = mk({ logDir: dir });
      await m.lease();
      m.st.shotFails = true;
      m.answers.push("once");
      expect((await m.call("computer_key", { key: "tab" })).error).toBe(false);
      expect(m.logs[0]!.before).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("blocked list file", () => {
  test("is copied to your folder on first use, can be edited, and falls back to the defaults", () => {
    const dir = mkdtempSync(join(tmpdir(), "belay-blk-"));
    try {
      const file = join(dir, "computer-blocked.json");
      const get = blockedFromFile(file);
      expect(existsSync(file)).toBe(true);
      for (const n of ["Terminal", "Keychain Access", "System Settings", "1Password"]) expect(get()).toContain(n);
      writeFileSync(file, JSON.stringify({ apps: ["Foo"] }));
      expect(get()).toEqual(["Foo"]);
      writeFileSync(file, "not json");
      expect(get()).toContain("Terminal");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("platform backends", () => {
  test("the mac backend turns calls into the right commands", async () => {
    const cmds: string[][] = [];
    const b = macBackend(async (c) => { cmds.push(c); return { code: 0, stdout: c.includes("pixelWidth") ? "pixelWidth: 2000" : "[]", stderr: "" }; });
    await b.listWindows();
    await b.openApp("TextEdit");
    expect(cmds[1]).toEqual(["/usr/bin/open", "-a", "TextEdit"]);
    await expect(b.key("banana", [])).rejects.toThrow("know the key");
    await expect(b.key("a", ["hyper"])).rejects.toThrow("Modifiers");
    await b.key("return", ["cmd"]);
    expect(cmds.at(-1)!.join(" ")).toContain("key code 36 using {command down}");
  });
  test("other platforms say plainly that it is not built yet", async () => {
    await expect(unsupportedBackend("win32").listWindows()).rejects.toThrow("not built for win32");
  });
});

describe("visible pointer intent (T-43)", () => {
  const node = (name: string, x: number, y: number): AxNode => ({ role: "AXButton", name, x, y, w: 80, h: 30 });

  test("the target is sent BEFORE the click runs, then acting, then done", async () => {
    const m = mk({ nodes: [node("Send", 500, 300)] });
    await m.lease();
    m.answers.push("once");
    await m.call("computer_click", { x: 410, y: 260 });
    expect(m.intents.map((i) => i.phase)).toEqual(["pending", "acting", "done"]);
    const [pending, acting] = m.intents;
    expect(pending!.seen.some((c) => c.startsWith("click:"))).toBe(false); // nothing had been clicked when the pointer was told
    expect(acting!.seen.some((c) => c.startsWith("click:"))).toBe(false);
    expect(m.intents[2]!.seen.some((c) => c.startsWith("click:"))).toBe(true);
    expect(pending).toMatchObject({ kind: "click", x: 510, y: 310, label: "click Send" }); // TEXTEDIT at 100,50; scale 1
  });

  test("the point is converted with the picture's real scale, not an assumed 1280", async () => {
    const wide: WindowInfo = { id: 44, app: "Notes", pid: 9, title: "n", x: -1600, y: 100, w: 1600, h: 1000 }; // a second display on the left, 1600 pt wide
    const m = mk({ windows: [wide, TEXTEDIT] });
    await m.lease(wide);
    m.answers.push("once");
    await m.call("computer_click", { x: 640, y: 400 });
    const i = m.intents[0]!;
    expect(i.shot).toEqual({ width: 1280, height: 800, scale: 1.25 });
    expect({ x: i.x, y: i.y }).toEqual({ x: -800, y: 600 });
    expect(m.calls.filter((c) => c.startsWith("click:"))).toEqual(["click:-800,600:click"]); // the intent is exactly where the click lands
  });

  test("a refused card sends pending then refused, and nothing is clicked", async () => {
    const m = mk();
    await m.lease();
    m.answers.push(null);
    expect((await m.call("computer_click", { x: 10, y: 10 })).error).toBe(true);
    expect(m.intents.map((i) => i.phase)).toEqual(["pending", "refused"]);
    expect(m.calls.some((c) => c.startsWith("click:"))).toBe(false);
  });

  test("a failed action ends refused, not done", async () => {
    const m = mk();
    await m.lease();
    m.b.click = async () => { throw new Error("blocked"); };
    m.answers.push("once");
    await m.call("computer_click", { x: 10, y: 10 });
    expect(m.intents.at(-1)!.phase).toBe("refused");
  });

  test("typing and keys have no point; a password field's name is never put in the label", async () => {
    const m = mk({ nodes: [{ role: "AXTextField", name: "hunter2-secret", x: 105, y: 55, w: 100, h: 20, secure: true }] });
    await m.lease();
    m.answers.push("once", "once");
    await m.call("computer_type", { text: "hi" });
    await m.call("computer_click", { x: 20, y: 20 });
    const t = m.intents.find((i) => i.kind === "type")!;
    expect(t.x).toBeUndefined();
    const c = m.intents.find((i) => i.kind === "click")!;
    expect(c.label).toBe("click password field");
  });

  test("a point outside the picture sends no coordinates (the guard refuses the click itself)", async () => {
    const m = mk();
    await m.lease();
    m.answers.push("once");
    expect((await m.call("computer_click", { x: 5000, y: 5 })).error).toBe(true);
    expect(m.intents).toHaveLength(0); // refused by the guard before any intent
  });

  test("taking control during the flight cancels the action", async () => {
    const f = fakeBackend();
    const phases: string[] = [];
    const comp = new Computer({ backend: f.b, settleMs: 0, leadMs: 30, blocked: () => [], onIntent: (_t, i) => phases.push(i.phase), schedule: () => () => {} });
    comp.start("ws-aaaaaa", TEXTEDIT);
    await comp.look("ws-aaaaaa");
    const ctx: ToolCtx = { thread: "ws-aaaaaa", engine: "claude", note: () => {}, ask: async () => true, askChoice: async () => "once" };
    const run = comp.perform(ctx, { kind: "click", x: 10, y: 10, click: "click" });
    setTimeout(() => comp.takeControl("ws-aaaaaa"), 10);
    await expect(run).rejects.toThrow("taken control");
    expect(phases).toEqual(["pending", "acting", "refused"]);
    expect(f.calls.some((c) => c.startsWith("click:"))).toBe(false);
  });
});
