// Linux background service: a systemd user unit (no root). Same rules as the Mac one: shown before it is written, and uninstall
// removes only a file carrying Belay's marker. UNVERIFIED on a real systemd box: the commands are the documented ones.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BackgroundService, Sh } from "../types";

export const UNIT = "belayd.service";
const MARKER = "belay-managed";

export interface SystemdEnv {
  /** ~/.config/systemd/user, or a temp dir in tests. */
  dir: string;
  stateDir: string;
  belayd: string;
  /** Runs systemctl; injected so tests touch no real systemd. */
  run: Sh;
}

/** systemd splits ExecStart on spaces; quote any argument that needs it. */
const arg = (a: string) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `"${a.replace(/(["\\])/g, "\\$1").replace(/%/g, "%%")}"`);

export function unitFor(e: SystemdEnv, listen?: string): string {
  const args = [e.belayd, "--headless", "--state-dir", e.stateDir, ...(listen ? ["--listen", listen] : [])];
  return `# ${MARKER}: written by \`belay service install\`. \`belay service uninstall\` deletes only a file with this marker.
[Unit]
Description=Belay (belayd --headless)

[Service]
ExecStart=${args.map(arg).join(" ")}
Restart=always
StandardOutput=append:${join(e.stateDir, "belayd.log")}
StandardError=append:${join(e.stateDir, "belayd.log")}

[Install]
WantedBy=default.target
`;
}

export function systemdService(e: SystemdEnv): BackgroundService {
  const path = join(e.dir, UNIT);
  const ours = () => { try { return readFileSync(path, "utf8").includes(MARKER); } catch { return false; } };
  const ctl = (...a: string[]) => e.run(["systemctl", "--user", ...a]);
  return {
    path: () => path,
    definition: (listen) => unitFor(e, listen),
    async install(listen) {
      if (existsSync(path) && !ours()) return { ok: false, why: `${path} exists and was not written by Belay. Move it away first; Belay will not overwrite it.` };
      mkdirSync(e.dir, { recursive: true });
      mkdirSync(e.stateDir, { recursive: true, mode: 0o700 });
      writeFileSync(path, unitFor(e, listen), { mode: 0o644 });
      await ctl("daemon-reload");
      const r = await ctl("enable", "--now", UNIT);
      return r.code === 0 ? { ok: true, path, loaded: true, note: "loaded" } : { ok: true, path, loaded: false, note: `written, but systemctl said: ${r.out.slice(0, 200) || `exit ${r.code}`}` };
    },
    async uninstall() {
      if (!existsSync(path)) return { ok: true, removed: false };
      if (!ours()) return { ok: false, why: `${path} was not written by Belay, so it is left alone.` };
      await ctl("disable", "--now", UNIT);
      unlinkSync(path);
      await ctl("daemon-reload");
      return { ok: true, removed: true };
    },
    async status() {
      const installed = existsSync(path);
      const loaded = installed && (await ctl("is-active", UNIT)).code === 0;
      return { installed, ours: installed && ours(), loaded, path };
    },
  };
}
