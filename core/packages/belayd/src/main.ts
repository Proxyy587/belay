// belayd entry point: `bun src/main.ts [--socket <path>]`, or `belayd --hook <agent> <event>` (the belay-hook shim).
// The shim path loads nothing but the hook module, so an agent's hook starts fast and never starts the server.
if (process.argv[2] === "--hook") {
  const { hookMain } = await import("./sessions/hook");
  await hookMain(process.argv.slice(3));
}

const { homedir } = await import("node:os");
const { join } = await import("node:path");
const { realDeps } = await import("./engines/detect");
const { startServer } = await import("./server");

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

const i = process.argv.indexOf("--socket");
const socketPath = i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : join(homedir(), "Library/Application Support/Belay/belayd.sock");
const server = startServer({ socketPath, deps: realDeps(), ptyd: true });
console.log(`belayd listening on ${server.socketPath}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { server.stop(); process.exit(0); });

// `--exit-with-parent`: the app holds our stdin; when it quits or dies the pipe closes and so do we (no orphan daemon).
if (process.argv.includes("--exit-with-parent")) {
  void (async () => { for await (const _ of Bun.stdin.stream()) { /* drain */ } server.stop(); process.exit(0); })();
}
