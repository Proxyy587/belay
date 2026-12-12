// platform/: paths per OS, the Linux and Windows port parsers on real-looking output, the systemd and Task Scheduler services and the
// notifiers, all against injected fake runners. Nothing here spawns a real OS tool, so it runs the same on macOS, Linux and Windows.
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPlatform, osId, pathsFor, portScannerFor } from "./index";
import { osascriptNotifier } from "./darwin/notify";
import { notifySendNotifier } from "./linux/notify";
import { parseSs, ssScanner } from "./linux/ports";
import { systemdService, UNIT } from "./linux/systemd";
import { toastNotifier } from "./win32/notify";
import { netstatScanner, parseNetstat, parseTasklist } from "./win32/ports";
import { taskService, TASK } from "./win32/taskscheduler";

const tmp = mkdtempSync(join(tmpdir(), "belay-platform-"));

test("paths: Mac keeps its Library folders, Linux follows XDG, Windows uses APPDATA", () => {
  const m = pathsFor("darwin", "/Users/me");
  expect(m.appDir).toBe(join("/Users/me", "Library/Application Support/Belay"));
  expect(m.belaydSocket).toBe(join("/Users/me", "Library/Application Support/Belay/belayd.sock"));
  expect(m.hooksSocket).toBe(join(m.appDir, "hooks.sock"));
  expect(m.agentHooksSocket).toBe(join(m.appDir, "agent-hooks.sock"));
  expect(m.serviceDir).toBe(join("/Users/me", "Library/LaunchAgents"));
  expect(m.headlessSocket).toBe(join("/Users/me", ".belay/headless/belayd.sock"));
  expect(pathsFor("darwin", "/Users/me", { BELAY_LAUNCH_AGENTS_DIR: "/t" }).serviceDir).toBe("/t");
  const l = pathsFor("linux", "/home/me");
  expect(l.appDir).toBe(join("/home/me", ".local/share/belay"));
  expect(l.serviceDir).toBe(join("/home/me", ".config/systemd/user"));
  expect(pathsFor("linux", "/home/me", { XDG_DATA_HOME: "/d", XDG_CONFIG_HOME: "/c" })).toMatchObject({ appDir: join("/d", "belay"), serviceDir: join("/c", "systemd/user") });
  const w = pathsFor("win32", "C:\\Users\\me", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" });
  expect(w.appDir).toBe(join("C:\\Users\\me\\AppData\\Roaming", "Belay"));
  expect(osId("freebsd")).toBe("linux");
});

const SS = `State   Recv-Q  Send-Q   Local Address:Port    Peer Address:Port  Process
LISTEN  0       4096     127.0.0.53%lo:53           0.0.0.0:*
LISTEN  0       128            0.0.0.0:22           0.0.0.0:*      users:(("sshd",pid=900,fd=3))
LISTEN  0       511            0.0.0.0:3000         0.0.0.0:*      users:(("node",pid=1234,fd=19))
LISTEN  0       511               [::]:3000            [::]:*      users:(("node",pid=1234,fd=20))
LISTEN  0       128               [::]:22              [::]:*      users:(("sshd",pid=900,fd=4),("sshd",pid=1,fd=3))
LISTEN  0       511                  *:8080               *:*      users:(("bun",pid=4321,fd=11))
LISTEN  0       5            127.0.0.1:631           0.0.0.0:*
`;

test("ss -ltnp: pid, program, port; one server once; sockets we cannot attribute are skipped", () => {
  expect(parseSs(SS)).toEqual([
    { pid: 900, command: "sshd", port: 22, address: "0.0.0.0" },
    { pid: 1234, command: "node", port: 3000, address: "0.0.0.0" },
    { pid: 1, command: "sshd", port: 22, address: "::" },
    { pid: 4321, command: "bun", port: 8080, address: "*" },
  ]);
  expect(parseSs("")).toEqual([]);
});

test("ss scanner adds each process's working folder and survives a missing ss", async () => {
  const seen: string[][] = [];
  const s = ssScanner(async (argv) => { seen.push(argv); return { code: 0, stdout: SS }; }, async (pid) => (pid === 1234 ? "/work/web" : undefined));
  const all = await s.scan();
  expect(seen).toEqual([["ss", "-ltnp"]]);
  expect(all.find((x) => x.pid === 1234)?.cwd).toBe("/work/web");
  expect(all.find((x) => x.pid === 4321)?.cwd).toBeUndefined();
  expect(await ssScanner(async () => ({ code: 127, stdout: "" })).scan()).toEqual([]);
});

const NETSTAT = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1128
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       7312
  TCP    127.0.0.1:5432         0.0.0.0:0              LISTENING       5100
  TCP    127.0.0.1:50422        127.0.0.1:3000         ESTABLISHED     8800
  TCP    [::]:445               [::]:0                 LISTENING       4
  TCP    [::]:3000              [::]:0                 LISTENING       7312
`;
const TASKLIST = `"System","4","Services","0","144 K"\r\n"node.exe","7312","Console","1","45,000 K"\r\n"postgres.exe","5100","Services","0","20,112 K"\r\n`;

test("netstat -ano: listeners only, pid kept, one server once", () => {
  expect(parseNetstat(NETSTAT).map((x) => [x.pid, x.port, x.address])).toEqual([[1128, 135, "0.0.0.0"], [7312, 3000, "0.0.0.0"], [5100, 5432, "127.0.0.1"], [4, 445, "::"]]);
  expect(parseNetstat("")).toEqual([]);
  expect(parseTasklist(TASKLIST).get(7312)).toBe("node.exe");
});

test("netstat scanner names programs through tasklist and has no working folder", async () => {
  const s = netstatScanner(async (argv) => (argv[0] === "netstat" ? { code: 0, stdout: NETSTAT } : { code: 0, stdout: TASKLIST }));
  const all = await s.scan();
  expect(all.find((x) => x.port === 3000)).toEqual({ pid: 7312, port: 3000, address: "0.0.0.0", command: "node.exe" });
  expect(all.every((x) => x.cwd === undefined)).toBe(true);
  expect(await netstatScanner(async () => ({ code: 1, stdout: "" })).scan()).toEqual([]);
});

test("portScannerFor picks the right tool per OS", async () => {
  const calls: string[] = [];
  const exec = async (argv: string[]) => { calls.push(argv[0]!); return { code: 0, stdout: "" }; };
  await portScannerFor("darwin", exec).scan(); await portScannerFor("linux", exec).scan(); await portScannerFor("win32", exec).scan();
  expect(calls).toEqual(["/usr/sbin/lsof", "ss", "netstat"]);
});

function fakeSh() { const calls: string[][] = []; return { calls, run: async (a: string[]) => { calls.push(a); return { code: 0, out: "" }; } }; }

test("systemd: shows the unit, writes only Belay's own, enables it, and leaves a foreign unit alone", async () => {
  const { calls, run } = fakeSh();
  const dir = mkdtempSync(join(tmp, "sd-"));
  const svc = systemdService({ dir, stateDir: join(dir, "state"), belayd: "/opt/belay app/belayd", run });
  const unit = svc.definition("127.0.0.1:7878");
  expect(unit).toContain("ExecStart=\"/opt/belay app/belayd\" --headless --state-dir");
  expect(unit).toContain("--listen 127.0.0.1:7878");
  expect(unit).toContain("belay-managed");
  expect(existsSync(svc.path())).toBe(false);
  expect(await svc.install()).toMatchObject({ ok: true, loaded: true });
  expect(calls.at(-1)).toEqual(["systemctl", "--user", "enable", "--now", UNIT]);
  expect(await svc.status()).toMatchObject({ installed: true, ours: true, loaded: true });
  expect(await svc.uninstall()).toEqual({ ok: true, removed: true });
  expect(existsSync(svc.path())).toBe(false);
  writeFileSync(svc.path(), "[Service]\nmine");
  expect(await svc.install()).toMatchObject({ ok: false });
  expect(await svc.uninstall()).toMatchObject({ ok: false });
  expect(readFileSync(svc.path(), "utf8")).toBe("[Service]\nmine");
});

test("Task Scheduler: XML escapes odd paths, schtasks is called with argv, foreign file untouched", async () => {
  const { calls, run } = fakeSh();
  const dir = mkdtempSync(join(tmp, "ts-"));
  const svc = taskService({ dir, stateDir: join(dir, "state"), belayd: "C:\\Program Files\\Belay & Co\\belayd.exe", run });
  const xml = svc.definition();
  expect(xml).toContain("<Command>C:\\Program Files\\Belay &amp; Co\\belayd.exe</Command>");
  expect(xml).toContain("<LogonTrigger>");
  expect(await svc.install()).toMatchObject({ ok: true, loaded: true });
  expect(calls.at(-1)).toEqual(["schtasks", "/Create", "/TN", TASK, "/XML", svc.path(), "/F"]);
  expect(await svc.uninstall()).toEqual({ ok: true, removed: true });
  expect(calls.at(-1)).toEqual(["schtasks", "/Delete", "/TN", TASK, "/F"]);
  writeFileSync(svc.path(), "<Task>mine</Task>");
  expect(await svc.install()).toMatchObject({ ok: false });
  expect(await svc.uninstall()).toMatchObject({ ok: false });
});

test("a failing service manager is reported, not thrown", async () => {
  const dir = mkdtempSync(join(tmp, "bad-"));
  const svc = systemdService({ dir, stateDir: join(dir, "s"), belayd: "/b", run: async () => ({ code: 1, out: "Failed to connect to bus" }) });
  const r = await svc.install();
  expect(r).toMatchObject({ ok: true, loaded: false });
  expect(r.ok && r.note).toContain("Failed to connect to bus");
});

test("notifiers pass text as argv, never through a shell, and escape quotes", async () => {
  const { calls, run } = fakeSh();
  expect(await notifySendNotifier(run).notify({ title: "T", body: "B" })).toBe(true);
  expect(calls.at(-1)).toEqual(["notify-send", "--app-name=Belay", "--", "T", "B"]);
  await osascriptNotifier(run).notify({ title: 'a"b', body: "c\\d" });
  expect(calls.at(-1)).toEqual(["/usr/bin/osascript", "-e", 'display notification "c\\\\d" with title "a\\"b"']);
  await toastNotifier(run).notify({ title: "it's <x>", body: "b" });
  const script = calls.at(-1)![4]!;
  expect(calls.at(-1)![0]).toBe("powershell");
  expect(script).toContain("it''s &lt;x&gt;");
  expect(await notifySendNotifier(async () => ({ code: 127, out: "" })).notify({ title: "t", body: "b" })).toBe(false);
});

test("createPlatform wires one OS's pieces together", () => {
  for (const os of ["darwin", "linux", "win32"] as const) {
    const p = createPlatform(os, { home: "/h", env: { HOME: "/h" }, belayd: "/b" });
    expect(p.os).toBe(os);
    expect(p.paths.os).toBe(os);
    expect(p.service.path()).toContain(p.paths.serviceDir);
  }
});
