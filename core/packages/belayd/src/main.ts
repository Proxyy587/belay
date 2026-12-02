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

const i = process.argv.indexOf("--socket");
const socketPath = i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : join(homedir(), "Library/Application Support/Belay/belayd.sock");
const server = startServer({ socketPath, deps: realDeps() });
console.log(`belayd listening on ${server.socketPath}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { server.stop(); process.exit(0); });

// `--exit-with-parent`: the app holds our stdin; when it quits or dies the pipe closes and so do we (no orphan daemon).
if (process.argv.includes("--exit-with-parent")) {
  void (async () => { for await (const _ of Bun.stdin.stream()) { /* drain */ } server.stop(); process.exit(0); })();
}
