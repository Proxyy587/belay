// `belay service install|uninstall|status`: a launchd user agent that keeps `belayd --headless` running when nobody is logged in to the app.
// Off unless the user runs install. The plist is printed before anything is written; uninstall removes only a file that carries
// Belay's own marker, so a plist the user made under the same name is never touched. No root, no daemon-level install.
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathsFor } from "../paths";
import type { BackgroundService } from "../types";

export const LABEL = "app.belay.belayd";
const MARKER = "belay-managed";

export interface ServiceEnv {
  /** ~/Library/LaunchAgents, or a temp dir in tests. */
  dir: string;
  /** Where headless state, logs and the socket live (default ~/.belay/headless). */
  stateDir: string;
  /** The belayd program to run. */
  belayd: string;
  uid: number;
  /** Runs launchctl; injected so tests touch no real launchd. */
  launchctl(args: string[]): Promise<{ code: number; out: string }>;
}

export function defaultServiceEnv(env: Record<string, string | undefined>): ServiceEnv {
  const paths = pathsFor("darwin", env.HOME || homedir(), env);
  return {
    dir: paths.serviceDir,
    stateDir: paths.headlessDir,
    belayd: env.BELAYD_PATH || join(process.execPath, "..", "belayd"),
    uid: process.getuid?.() ?? 501,
    launchctl: async (args) => {
      try {
        const p = Bun.spawn(["/bin/launchctl", ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
        const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
        return { code, out: (out + err).trim() };
      } catch (e) { return { code: 127, out: String(e instanceof Error ? e.message : e) }; }
    },
  };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const plistPath = (e: ServiceEnv) => join(e.dir, `${LABEL}.plist`);

export function plistFor(e: ServiceEnv, listen?: string): string {
  const args = [e.belayd, "--headless", "--state-dir", e.stateDir, ...(listen ? ["--listen", listen] : [])];
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <!-- ${MARKER}: written by \`belay service install\`. \`belay service uninstall\` deletes only a file with this marker. -->
  <key>ProgramArguments</key>
  <array>
${args.map((a) => `    <string>${esc(a)}</string>`).join("\n")}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardOutPath</key><string>${esc(join(e.stateDir, "belayd.log"))}</string>
  <key>StandardErrorPath</key><string>${esc(join(e.stateDir, "belayd.log"))}</string>
</dict>
</plist>
`;
}

const ours = (e: ServiceEnv) => { try { return readFileSync(plistPath(e), "utf8").includes(MARKER); } catch { return false; } };
const domain = (e: ServiceEnv) => `gui/${e.uid}`;

/** Write the agent (only after the caller showed the plist) and load it. */
export async function install(e: ServiceEnv, listen?: string): Promise<{ ok: true; path: string; loaded: boolean; note: string } | { ok: false; why: string }> {
  const path = plistPath(e);
  if (existsSync(path) && !ours(e)) return { ok: false, why: `${path} exists and was not written by Belay. Move it away first; Belay will not overwrite it.` };
  mkdirSync(e.dir, { recursive: true });
  mkdirSync(e.stateDir, { recursive: true, mode: 0o700 });
  if (ours(e)) await e.launchctl(["bootout", `${domain(e)}/${LABEL}`]);
  writeFileSync(path, plistFor(e, listen), { mode: 0o644 });
  const r = await e.launchctl(["bootstrap", domain(e), path]);
  return r.code === 0 ? { ok: true, path, loaded: true, note: "loaded" } : { ok: true, path, loaded: false, note: `written, but launchctl said: ${r.out.slice(0, 200) || `exit ${r.code}`}` };
}

export async function uninstall(e: ServiceEnv): Promise<{ ok: true; removed: boolean } | { ok: false; why: string }> {
  const path = plistPath(e);
  if (!existsSync(path)) return { ok: true, removed: false };
  if (!ours(e)) return { ok: false, why: `${path} was not written by Belay, so it is left alone.` };
  await e.launchctl(["bootout", `${domain(e)}/${LABEL}`]);
  unlinkSync(path);
  return { ok: true, removed: true };
}

export async function status(e: ServiceEnv): Promise<{ installed: boolean; ours: boolean; loaded: boolean; path: string }> {
  const path = plistPath(e);
  const installed = existsSync(path);
  const loaded = installed && (await e.launchctl(["print", `${domain(e)}/${LABEL}`])).code === 0;
  return { installed, ours: installed && ours(e), loaded, path };
}

/** The launchd service behind the common interface; behaviour is exactly the functions above. */
export function launchdService(e: ServiceEnv): BackgroundService {
  return { path: () => plistPath(e), definition: (listen) => plistFor(e, listen), install: (l) => install(e, l), uninstall: () => uninstall(e), status: () => status(e) };
}
