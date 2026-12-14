// The cheap model behind the auto-router (T-24): one tiny prompt to the cheapest model of the first Ready provider, through the same
// adapters the Test button uses, with no tools. It runs only when a room message names nobody; with no Ready provider it does nothing
// and the keyword router decides. Never auto-answers an approval: asking for one is a failure.
import type { Adapter, Sink } from "../agents/process";
import { cheapestModel, type TestDeps } from "../engines/testcall";
import type { Ask, Cand } from "./autoroute";

export const ROUTE_TIMEOUT_MS = 12_000;

export function parseChoice(text: string): { buddy: string; reason: string } | null {
  const m = /\{[^{}]*\}/.exec(text);
  if (!m) return null;
  try {
    const o = JSON.parse(m[0]) as { buddy?: unknown; reason?: unknown };
    return typeof o.buddy === "string" && o.buddy ? { buddy: o.buddy, reason: typeof o.reason === "string" ? o.reason : "" } : null;
  } catch { return null; }
}

export function modelRouter(d: TestDeps, timeoutMs = ROUTE_TIMEOUT_MS): Ask {
  return async (text, cands: Cand[]) => {
    const s = (await d.setup()).find((p) => p.state === "ready");
    if (!s) return null;
    const model = cheapestModel(s, await d.models(s).catch(() => []));
    const list = cands.map((c) => `- ${c.buddy}: ${c.job}${c.description ? `. ${c.description.replace(/\s+/g, " ").slice(0, 200)}` : ""}`).join("\n");
    const prompt = `Pick the one Crew buddy best suited to the user's message. Buddies:\n${list}\n\nMessage: ${text.slice(0, 1000)}\n\nAnswer with only JSON: {"buddy":"<id>","reason":"<one short sentence>"}`;
    let adapter: Adapter | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      let out = "";
      const result = new Promise<string | null>((resolve) => {
        const sink: Sink = (e) => {
          if (e.kind === "text") out += e.text;
          else if (e.kind === "approval") resolve(null);
          else if (e.kind === "done") resolve(e.reason === "end" ? out : null);
        };
        adapter = d.adapter(s, model, sink);
        if (!adapter) return resolve(null);
        adapter.prompt(prompt, { model: model ?? undefined }).catch(() => resolve(null));
      });
      const timeout = new Promise<null>((r) => { timer = setTimeout(() => r(null), timeoutMs); });
      const got = await Promise.race([result, timeout]);
      return got === null ? null : parseChoice(got);
    } catch { return null; }
    finally {
      if (timer) clearTimeout(timer);
      try { (adapter as Adapter | null)?.cancel(); } catch { /* gone */ }
      try { (adapter as Adapter | null)?.close(); } catch { /* gone */ }
    }
  };
}
