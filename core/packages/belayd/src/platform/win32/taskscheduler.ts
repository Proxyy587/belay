// Windows background service: a Task Scheduler task that starts belayd at logon (current user, no admin). The task XML is written
// to Belay's own folder, shown first, and removed only if it carries Belay's marker. UNVERIFIED on a real Windows machine.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundService, Sh } from "../types";

export const TASK = "Belay\\belayd";
const MARKER = "belay-managed";

export interface TaskEnv {
  /** Where the task XML is kept (Belay's own folder). */
  dir: string;
  stateDir: string;
  belayd: string;
  /** Runs schtasks; injected so tests touch no real scheduler. */
  run: Sh;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const quote = (a: string) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a);

export function taskXml(e: TaskEnv, listen?: string): string {
  const args = ["--headless", "--state-dir", e.stateDir, ...(listen ? ["--listen", listen] : [])];
  return `<?xml version="1.0" encoding="UTF-8"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <!-- ${MARKER}: written by \`belay service install\`. \`belay service uninstall\` deletes only a file with this marker. -->
  <RegistrationInfo><Description>Belay (belayd --headless)</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${esc(e.belayd)}</Command>
      <Arguments>${esc(args.map(quote).join(" "))}</Arguments>
    </Exec>
  </Actions>
</Task>
`;
}

export function taskService(e: TaskEnv): BackgroundService {
  const path = join(e.dir, "belayd-task.xml");
  const ours = () => { try { return readFileSync(path, "utf8").includes(MARKER); } catch { return false; } };
  return {
    path: () => path,
    definition: (listen) => taskXml(e, listen),
    async install(listen) {
      if (existsSync(path) && !ours()) return { ok: false, why: `${path} exists and was not written by Belay. Move it away first; Belay will not overwrite it.` };
      mkdirSync(e.dir, { recursive: true });
      mkdirSync(e.stateDir, { recursive: true });
      writeFileSync(path, taskXml(e, listen));
      const r = await e.run(["schtasks", "/Create", "/TN", TASK, "/XML", path, "/F"]);
      return r.code === 0 ? { ok: true, path, loaded: true, note: "loaded" } : { ok: true, path, loaded: false, note: `written, but schtasks said: ${r.out.slice(0, 200) || `exit ${r.code}`}` };
    },
    async uninstall() {
      if (!existsSync(path)) return { ok: true, removed: false };
      if (!ours()) return { ok: false, why: `${path} was not written by Belay, so it is left alone.` };
      await e.run(["schtasks", "/Delete", "/TN", TASK, "/F"]);
      unlinkSync(path);
      return { ok: true, removed: true };
    },
    async status() {
      const installed = existsSync(path);
      const loaded = installed && (await e.run(["schtasks", "/Query", "/TN", TASK])).code === 0;
      return { installed, ours: installed && ours(), loaded, path };
    },
  };
}
