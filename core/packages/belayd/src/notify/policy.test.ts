import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NotifySettings } from "@belay/protocol";
import { NotifyPolicy, bannerAnswers, inQuietHours, type Candidate } from "./policy";

// 2026-11-27 is a Friday (day 5). Local time is used, so build dates from parts.
const at = (h: number, m = 0, day = 27) => new Date(2026, 10, day, h, m);
let clock = at(12);
const mk = (file: string | null = null) => new NotifyPolicy(file, () => clock);
const cand = (over: Partial<Candidate> = {}): Candidate => ({ kind: "approval", title: "Porter needs you", body: "Run bun test?", link: { workspaceId: "ws-a" }, ...over });
const why = (d: ReturnType<NotifyPolicy["decide"]>) => (d.show ? "shown" : d.why);

describe("quiet hours", () => {
  const q = (over = {}) => NotifySettings.parse({ quiet: { enabled: true, ...over } }).quiet;
  test("off by default and when disabled", () => { expect(inQuietHours(NotifySettings.parse({}).quiet, at(23))).toBe(false); });
  test("an overnight range covers late evening and early morning, not midday", () => {
    expect(inQuietHours(q(), at(23))).toBe(true);
    expect(inQuietHours(q(), at(6, 59))).toBe(true);
    expect(inQuietHours(q(), at(7))).toBe(false);
    expect(inQuietHours(q(), at(12))).toBe(false);
  });
  test("a same-day range", () => { const r = q({ range: { start: "13:00", end: "14:00" } }); expect(inQuietHours(r, at(13, 30))).toBe(true); expect(inQuietHours(r, at(14))).toBe(false); });
  test("a day can have its own range or none", () => {
    // Friday (5) is off; Saturday (6) starts at 23:00.
    const r = q({ days: { "5": null, "6": { start: "23:00", end: "09:00" } } });
    expect(inQuietHours(r, at(23, 30, 27))).toBe(false);
    expect(inQuietHours(r, at(23, 30, 28))).toBe(true);
    // Saturday's overnight range still covers early Sunday; Friday's has no range, so early Saturday is not quiet.
    expect(inQuietHours(r, at(8, 0, 29))).toBe(true);
    expect(inQuietHours(r, at(3, 0, 28))).toBe(false);
  });
});

describe("what may interrupt", () => {
  test("a plain approval shows and carries the workspace and task link", () => {
    const d = mk().decide(cand({ link: { workspaceId: "ws-a", taskId: "t-1" } }));
    expect(d.show && d.notice.link).toEqual({ workspaceId: "ws-a", taskId: "t-1" });
  });
  test("a finished notice with nothing to show says nothing", () => {
    const p = mk();
    expect(why(p.decide(cand({ kind: "finished", result: "   " })))).toBe("empty");
    expect(why(p.decide(cand({ kind: "finished", result: null })))).toBe("empty");
    expect(why(p.decide(cand({ kind: "finished", result: "Fixed the flaky test" })))).toBe("shown");
  });
  test("quiet hours silence it; a tell topic passes", () => {
    const p = mk();
    p.set({ quiet: { enabled: true } });
    clock = at(23);
    expect(why(p.decide(cand()))).toBe("quiet-hours");
    p.tell("bun test");
    expect(why(p.decide(cand()))).toBe("shown");
    clock = at(12);
  });
  test("a muted buddy is silent, others are not", () => {
    const p = mk();
    p.set({ mutedBuddies: ["porter"] });
    expect(why(p.decide(cand({ buddy: "porter" })))).toBe("buddy-muted");
    expect(why(p.decide(cand({ buddy: "scout" })))).toBe("shown");
  });
  test("never beats tell", () => {
    const p = mk();
    p.tell("deploy"); p.never("deploy");
    expect(why(p.decide(cand({ title: "Deploy finished", kind: "finished", result: "ok" })))).toBe("never");
  });
  test("silent while you are looking at that workspace, not another", () => {
    const p = mk();
    p.setFocus({ appFocused: true, workspaceId: "ws-a" });
    expect(why(p.decide(cand()))).toBe("focused");
    expect(why(p.decide(cand({ link: { workspaceId: "ws-b" } })))).toBe("shown");
    p.setFocus({ appFocused: false, workspaceId: null });
    expect(why(p.decide(cand()))).toBe("shown");
    p.set({ silenceWhenFocused: false });
    p.setFocus({ appFocused: true, workspaceId: "ws-a" });
    expect(why(p.decide(cand()))).toBe("shown");
  });
});

describe("routines", () => {
  const fail = (): Candidate => cand({ kind: "failed", title: "Morning review failed", body: "no agent slot", link: { automationId: "au-1", runId: "run-1" }, routineId: "au-1" });
  test("a routine announces its failure once, until it works again", () => {
    const p = mk();
    expect(why(p.decide(fail()))).toBe("shown");
    expect(why(p.decide(fail()))).toBe("repeat-failure");
    expect(why(p.decide(fail()))).toBe("repeat-failure");
    p.decide(cand({ kind: "finished", result: "all good", routineId: "au-1" }));
    expect(why(p.decide(fail()))).toBe("shown");
  });
  test("a failure that was silenced does not use up the one notice", () => {
    const p = mk();
    p.set({ quiet: { enabled: true } });
    clock = at(23);
    expect(why(p.decide(fail()))).toBe("quiet-hours");
    clock = at(12);
    expect(why(p.decide(fail()))).toBe("shown");
  });
  test("stop sending me these mutes the routine, and it survives a restart with the never list", () => {
    const file = join(mkdtempSync(join(tmpdir(), "belayd-notify-")), "notifications.json");
    const a = mk(file);
    a.muteRoutine("au-1"); a.never("flaky"); a.decide(fail());
    const b = mk(file);
    expect(b.settings.mutedRoutines).toEqual(["au-1"]);
    expect(b.settings.never).toEqual(["flaky"]);
    expect(why(b.decide(cand({ kind: "finished", result: "x", routineId: "au-1" })))).toBe("routine-muted");
  });
  test("the one failure notice is remembered across a restart", () => {
    const file = join(mkdtempSync(join(tmpdir(), "belayd-notify-")), "notifications.json");
    expect(why(mk(file).decide(fail()))).toBe("shown");
    expect(why(mk(file).decide(fail()))).toBe("repeat-failure");
  });
  test("bad settings are refused and nothing changes", () => {
    const p = mk();
    expect(p.set({ quiet: { enabled: true, range: { start: "25:00", end: "07:00" } } })).toBe(false);
    expect(p.settings.quiet.enabled).toBe(false);
  });
});

describe("deleted routines", () => {
  test("forgetting a routine drops its failure mark and its mute, on disk too", () => {
    const file = join(mkdtempSync(join(tmpdir(), "belayd-notify-")), "notifications.json");
    const a = mk(file);
    a.decide(cand({ kind: "failed", title: "x failed", body: "b", link: { automationId: "au-9" }, routineId: "au-9" }));
    a.muteRoutine("au-9");
    a.forgetRoutine("au-9");
    const b = mk(file);
    expect(b.settings.mutedRoutines).toEqual([]);
    expect(JSON.parse(readFileSync(file, "utf8")).failing).toEqual([]);
  });
});

describe("pruning", () => {
  test("prune drops failure marks and mutes for routines that no longer exist, and keeps live ones", () => {
    const file = join(mkdtempSync(join(tmpdir(), "belayd-notify-")), "notifications.json");
    const a = mk(file);
    for (const id of ["r1", "r2"]) a.decide(cand({ kind: "failed", title: "x failed", body: "b", link: { automationId: id }, routineId: id }));
    a.muteRoutine("r1"); a.muteRoutine("r2");
    a.prune(new Set(["r1"]));
    const b = mk(file);
    expect(b.settings.mutedRoutines).toEqual(["r1"]);
    expect(JSON.parse(readFileSync(file, "utf8")).failing).toEqual(["r1"]);
  });
});

describe("bug sweep (B-083)", () => {
  test("a day whose range is empty (start = end) does not hide the night before it", () => {
    // Friday 22:00 to 07:00 runs into Saturday; Saturday itself has start = end (no range). 03:00 Saturday is still quiet.
    const r = NotifySettings.parse({ quiet: { enabled: true, range: { start: "22:00", end: "07:00" }, days: { "6": { start: "08:00", end: "08:00" } } } }).quiet;
    expect(inQuietHours(r, at(3, 0, 28))).toBe(true);
  });
  test("a shell that disconnects stops counting as focused", () => {
    clock = at(12);
    const p = mk();
    p.setFocus({ appFocused: true, workspaceId: "ws-a" }, "conn-1");
    expect(why(p.decide(cand()))).toBe("focused");
    p.dropFocus("conn-1");
    expect(why(p.decide(cand()))).toBe("shown");
  });
  test("a blank 'tell' or 'never' word never matches everything", () => {
    clock = at(12);
    const p = mk();
    p.set({ ...p.settings, never: [" "], tell: ["  "] });
    expect(why(p.decide(cand()))).toBe("shown");
  });
});

describe("answering from the banner", () => {
  const opts = (...o: [string, string, boolean][]) => o.map(([id, label, allow]) => ({ id, label, allow }));
  test("allow once and deny are offered; a standing rule never is", () => {
    expect(bannerAnswers(opts(["allow", "Allow", true], ["always", "Always allow: bun test", true], ["deny", "Don't allow", false])))
      .toEqual({ allowOptionId: "allow", denyOptionId: "deny" });
  });
  test("only standing or chat-wide allows means no Allow button (Deny only); no deny means no banner buttons", () => {
    expect(bannerAnswers(opts(["always", "Always allow: x", true], ["deny", "No", false]))).toEqual({ allowOptionId: null, denyOptionId: "deny" });
    expect(bannerAnswers(opts(["allow", "Allow", true]))).toBeNull();
    expect(bannerAnswers(opts(["allow-chat", "Allow for this chat", true], ["deny", "No", false]))).toEqual({ allowOptionId: null, denyOptionId: "deny" });
  });
  test("an approval carries its ids to the notice, and a finished one is replyable", () => {
    const p = mk();
    const d = p.decide(cand({ approval: { workspaceId: "ws-a", approvalId: "a1", allowOptionId: "allow", denyOptionId: "deny" } }));
    expect(d.show && d.notice.approval).toEqual({ workspaceId: "ws-a", approvalId: "a1", allowOptionId: "allow", denyOptionId: "deny" });
    const f = p.decide(cand({ kind: "finished", result: "done", title: "x finished" }));
    expect(f.show && f.notice.reply).toBe(true);
    const r = p.decide(cand({ kind: "finished", result: "done", routineId: "au-abc123" }));
    expect(r.show && r.notice.reply).toBeUndefined();
  });
});
