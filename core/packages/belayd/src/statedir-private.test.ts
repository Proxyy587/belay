// Release security pass: a state folder that already exists with open permissions (a user made it, or an old build did) is closed to others at start.
import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./server";

test.skipIf(process.platform === "win32")("belayd closes an open state folder to everyone but its owner", () => {
  const st = mkdtempSync(join(tmpdir(), "belay-priv-"));
  chmodSync(st, 0o755);
  const server = startServer({ socketPath: join(st, "belayd.sock"), stateDir: st, deps: { env: { PATH: "/bin" }, home: st, isExecutable: () => false, exec: async () => ({ code: 1, stdout: "", stderr: "" }) } });
  try {
    expect(statSync(st).mode & 0o777).toBe(0o700);
    expect(statSync(join(st, "belayd.sock")).mode & 0o777).toBe(0o600);
  } finally { server.stop(); }
});
