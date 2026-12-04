// Entry of the compiled `belay` program: bun build --compile packages/belayd/src/cli/main.ts
import { run } from "./run";

const code = await run(process.argv.slice(2), {
  out: (s) => process.stdout.write(s + "\n"),
  err: (s) => process.stderr.write(s + "\n"),
  readStdin: () => Bun.stdin.text(),
  env: process.env,
});
process.exit(code);
