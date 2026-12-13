// Live check for T-04: ask a real headless belayd for the provider list, then run a test call on the ones named.
//   bun e2e/live-provider-setup.ts <belayd socket> [id ...]     (default test: claude)
// A test call spends about a cent (Haiku). Run belayd with a throwaway --state-dir, never your real Belay state.
import { Client } from "./client";

const sock = process.argv[2]!; const ids = process.argv.slice(3);
const c = await Client.connect(sock);
const setup = await c.ask("providers.setup", {}, "providers.setup.result", 30_000);
console.log("providers.setup ->");
for (const p of setup.data.providers) console.log(JSON.stringify(p));
for (const id of ids.length ? ids : ["claude"]) {
  const t = await c.ask("providers.test", { id }, "providers.test.result", 60_000);
  console.log(`providers.test ${id} ->`, JSON.stringify(t.data.test));
}
c.close(); process.exit(0);
