// The test call: one tiny prompt to the cheapest model of a provider, through the same adapters the chat uses, so a pass means
// chatting will work. It runs only when the person asks, never in the background.
import type { ProviderSetup, ProviderTest } from "@belay/protocol";
import { classifyError, type ErrorKind } from "../agents/errors";
import type { Adapter, Sink } from "../agents/process";

export const TEST_PROMPT = "Reply with the single word OK.";
export const TEST_TIMEOUT_MS = 30_000;

export interface TestDeps {
  setup(): Promise<ProviderSetup[]>;
  /** The model ids the provider offers (insight, the saved custom agent, or the provider's list). */
  models(s: ProviderSetup): Promise<string[]>;
  /** The adapter that chats with this provider, in an empty folder. Throws when it cannot be made. */
  adapter(s: ProviderSetup, model: string | null, sink: Sink): Adapter | null;
  timeoutMs?: number;
  now?: () => number;
}

const SMALL = /haiku|nano|mini|flash|lite|small|tiny|fast|(^|[:\-_ ])(0\.5|1|1\.5|2|3|4|7|8)b($|[^0-9a-z])/i;

/** Claude takes its own alias. Elsewhere a small-looking name wins, else the first one listed. null: use the agent's own default. */
export function cheapestModel(s: ProviderSetup, models: string[]): string | null {
  if (s.id === "claude") return "haiku";
  return models.find((m) => SMALL.test(m)) ?? models[0] ?? null;
}

const done = (id: string, t0: number, now: () => number, r: Omit<ProviderTest, "id" | "ms">): ProviderTest => ({ id, ms: Math.max(0, Math.round(now() - t0)), ...r });
/** The plain sentence for a failed test. The agent's own words follow when they add something. */
function why(name: string, kind: ErrorKind, own: string | null | undefined): string {
  const tail = own?.trim() ? ` (${own.trim().slice(0, 200)})` : "";
  switch (kind) {
    case "login": return `${name} is not signed in. Run its sign-in command, then test again.${tail}`;
    case "usage-limit": return `${name} has hit its usage limit for now. Wait for it to reset, then test again.${tail}`;
    case "not-started": return `${name} could not be started. Check that it is installed, then test again.${tail}`;
    default: return `${name} did not answer.${tail}`;
  }
}
const fail = (kind: ErrorKind, message: string) => ({ ok: false as const, errorKind: kind, message: message.slice(0, 400) });

export async function runTest(id: string, d: TestDeps): Promise<ProviderTest> {
  const now = d.now ?? Date.now, t0 = now();
  const s = (await d.setup()).find((p) => p.id === id);
  if (!s) return done(id, t0, now, { ...fail("other", "Belay doesn't know that provider."), model: null });
  if (s.state === "not-installed") return done(id, t0, now, { ...fail("not-started", `${s.name} is not installed, so there is nothing to test.`), model: null });
  // A model list that never arrives must not hold the test hostage: give it a few seconds, then let the agent pick its own default.
  let listTimer: ReturnType<typeof setTimeout> | undefined;
  const listed = await Promise.race([d.models(s).catch(() => [] as string[]), new Promise<string[]>((r) => { listTimer = setTimeout(() => r([]), Math.min(8000, d.timeoutMs ?? TEST_TIMEOUT_MS)); })]);
  clearTimeout(listTimer);
  const model = cheapestModel(s, listed);
  let outcome: Omit<ProviderTest, "id" | "ms"> | null = null;
  let adapter: Adapter | null = null;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  try {
    let text = "";
    const result = new Promise<Omit<ProviderTest, "id" | "ms">>((resolve) => {
      const sink: Sink = (e) => {
        if (e.kind === "text") text += e.text;
        else if (e.kind === "approval") resolve({ ...fail("other", `${s.name} asked for permission to use a tool, which a test never allows.`), model });
        else if (e.kind === "done") {
          if (e.reason === "end") resolve({ ok: true, errorKind: null, message: `${s.name} answered${text.trim() ? ` ("${text.trim().slice(0, 40)}")` : ""} in ${(Math.max(0, now() - t0) / 1000).toFixed(1)} s.`, model });
          else if (e.reason === "cancelled") resolve({ ...fail("other", "The test was stopped."), model });
          else { const k = e.errorKind ?? classifyError(e.message); resolve({ ...fail(k, why(s.name, k, e.message)), model }); }
        }
      };
      adapter = d.adapter(s, model, sink);
      if (!adapter) return resolve({ ...fail("not-started", `Belay can't talk to ${s.name} yet.`), model });
      adapter.prompt(TEST_PROMPT, { model: model ?? undefined }).catch((err) => resolve({ ...fail("not-started", `${s.name} did not start: ${err instanceof Error ? err.message : String(err)}`), model }));
    });
    const timeout = new Promise<null>((r) => { deadline = setTimeout(() => r(null), d.timeoutMs ?? TEST_TIMEOUT_MS); });
    outcome = await Promise.race([result, timeout]);
    if (!outcome) outcome = { ...fail("other", `${s.name} did not answer in time (it took too long).`), model };
  } catch (e) {
    outcome = { ...fail("not-started", `${s.name} did not start: ${e instanceof Error ? e.message : String(e)}`), model };
  } finally {
    clearTimeout(deadline);
    try { (adapter as Adapter | null)?.cancel(); } catch { /* already gone */ }
    try { (adapter as Adapter | null)?.close(); } catch { /* already gone */ }
  }
  return done(id, t0, now, outcome);
}
