// `belay doctor` once spelled out ~/Library itself and so looked in the wrong folder on Linux and Windows. Paths come from platform/ only.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("the CLI never hardcodes a ~/Library path", () => {
  for (const f of ["run.ts", "doctor.ts", "main.ts"]) expect(readFileSync(join(import.meta.dir, f), "utf8")).not.toMatch(/Library\/(Application Support|LaunchAgents)/);
});
