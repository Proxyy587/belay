// belayd entry point: `bun src/main.ts [--socket <path>]`, or `belayd --hook <agent> <event>` (the belay-hook shim).
// The shim path loads nothing but the hook module, so an agent's hook starts fast and never starts the server.
if (process.argv[2] === "--hook") {
  const { hookMain } = await import("./sessions/hook");
  await hookMain(process.argv.slice(3));
}

const { installCrashGuard } = await import("./crashguard");
installCrashGuard();
const { currentPlatform } = await import("./platform");
const { join } = await import("node:path");
const { realDeps } = await import("./engines/detect");
const { startServer } = await import("./server");
const { defaultStateRoot } = await import("./transport");

// `--mcp`: not the daemon but the tool server an agent talks to (see tools/mcp.ts). Its socket and token come from the environment.
if (process.argv.includes("--mcp")) {
  const { runMcp } = await import("./tools/mcp");
  const sock = process.env.BELAY_TOOLS_SOCKET, token = process.env.BELAY_TOOL_TOKEN;
  if (!sock || !token) { console.error("belayd --mcp needs BELAY_TOOLS_SOCKET and BELAY_TOOL_TOKEN"); process.exit(2); }
  await runMcp(sock, token);
  process.exit(0);
}

// `--ptyd`: the process that owns the shells so they outlive the app (see tools/ptyd.ts).
if (process.argv.includes("--ptyd")) {
  const { runPtyd } = await import("./tools/ptyd");
  const k = process.argv.indexOf("--socket");
  if (k < 0 || !process.argv[k + 1]) { console.error("belayd --ptyd needs --socket <path>"); process.exit(2); }
  runPtyd(process.argv[k + 1]!);
  await new Promise(() => {}); // runs until it has been idle for a minute
}

// `--headless`: no app. State lives in --state-dir (default ~/.belay/headless); `--listen host:port` opens the paired-device listener
// (opt-in, ADR 0041); `--pair` prints a one-time pairing code. Without --listen nothing is reachable except over the 0600 socket.
const headless = process.argv.includes("--headless");
const arg = (name: string) => { const k = process.argv.indexOf(name); return k > 0 ? process.argv[k + 1] : undefined; };
const stateDir = arg("--state-dir") ?? (headless ? currentPlatform().paths.headlessDir : undefined);
const i = process.argv.indexOf("--socket");
const socketPath = i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : stateDir ? join(stateDir, "belayd.sock") : currentPlatform().paths.belaydSocket;
let remoteOverride;
const listen = arg("--listen");
if (listen) {
  const m = /^(.*):(\d{1,5})$/.exec(listen);
  if (!m) { console.error("--listen needs host:port, for example 127.0.0.1:7878"); process.exit(2); }
  remoteOverride = { enabled: true, host: m[1]!, port: Number(m[2]) };
}
// Shortened waits for live tests only (e2e/live-approvals.ts): a card nobody answers, and a card with nobody left to answer it.
const ms = (n: string) => { const v = Number(process.env[n]); return Number.isFinite(v) && v > 0 ? v : undefined; };
// Secrets go in the OS keychain when there is one (T-15). The app's own folder uses the plain service name, any other state folder its own.
const { pickStore, serviceFor } = await import("./platform/secrets");
const secrets = pickStore({ service: stateDir ? serviceFor(stateDir, "") : "Belay" });
// A second Belay (a second app copy, a headless service next to the app) must not take the live socket from the first: the first
// would be left running with nobody able to reach it and its agents orphaned. Leave quietly; the caller connects to the one that is up.
if (await (await import("./transport")).isLive(socketPath)) { console.log(`belayd is already running at ${socketPath}; not starting a second one`); process.exit(0); }
const server = startServer({ socketPath, stateDir, deps: realDeps(), ptyd: true, headlessBrowser: process.env.BELAY_HEADLESS_BROWSER === "1", remoteOverride, secrets, askTimeoutMs: ms("BELAY_ASK_TIMEOUT_MS"), orphanMs: ms("BELAY_ORPHAN_MS") });
console.log(`belayd listening on ${server.socketPath}`);
if (headless) {
  const st = server.remote.state();
  if (st.listening) console.log(`belayd remote listening on ws://${st.listening}/ws`);
  else if (st.error) console.error(st.error);
  else console.log("belayd remote is off (use --listen host:port)");
  if (process.argv.includes("--pair")) {
    const p = server.remote.startPairing();
    console.log(`pairing code: ${p.code} (valid 5 minutes, one use)`);
  }
}
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { server.stop(); process.exit(0); });

// `--exit-with-parent`: the app holds our stdin; when it quits or dies the pipe closes and so do we (no orphan daemon).
if (process.argv.includes("--exit-with-parent")) {
  void (async () => { for await (const _ of Bun.stdin.stream()) { /* drain */ } server.stop(); process.exit(0); })();
}
