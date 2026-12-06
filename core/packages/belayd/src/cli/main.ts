// Entry of the compiled `belay` program: bun build --compile packages/belayd/src/cli/main.ts
import { serve } from "./mcp";
import { run } from "./run";

const io = {
  out: (s: string) => process.stdout.write(s + "\n"),
  err: (s: string) => process.stderr.write(s + "\n"),
  readStdin: () => Bun.stdin.text(),
  env: process.env,
};
if (process.argv[2] === "mcp" && process.argv.length === 3) {
  await serve({ ...io, input: process.stdin as unknown as AsyncIterable<Uint8Array>, write: (s) => process.stdout.write(s) });
  process.exit(0);
}
process.exit(await run(process.argv.slice(2), io));
