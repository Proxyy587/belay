// One list of every AI Belay can use: the vendor CLIs, agents the person added by command, and API-key or local providers.
// Each row says Ready / Needs sign-in / Not installed / Error and the exact command to fix it. Belay only shows these commands;
// it never runs an install or a sign-in (ADR 0004, 0025). Every side effect is injected, so this runs the same on every OS.
import type { CustomAgent, EngineRow, Provider, ProviderSetup } from "@belay/protocol";
import { ENGINES } from "./catalog";

type Result<T> = { ok: true; value: T } | { ok: false; why: string };

export interface SetupDeps {
  /** The CLI rows (detect + connect plan). */
  engines(): Promise<EngineRow[]>;
  custom(): CustomAgent[];
  providers(): Provider[];
  /** Where a command's program lives on this machine, or null. */
  resolveCommand(program: string): string | null;
  /** Asks an API provider's address for its models. Never returns the key. */
  probe(p: Provider): Promise<Result<string[]>>;
}

function cliRow({ status: s, step }: EngineRow): ProviderSetup {
  const def = ENGINES.find((e) => e.id === s.id)!;
  const base = { id: s.id, kind: "cli" as const, name: s.name, version: s.version, path: s.path, install: null, signin: null };
  if (!s.installed) return { ...base, state: "not-installed", install: step.kind === "install" ? { command: step.command, url: step.url } : { command: def.install.command, url: def.install.url }, detail: `${s.name} is not installed on this computer.` };
  const signin = step.kind === "signin" ? { command: step.command } : null;
  if (s.auth === "signed-in") return { ...base, state: "ready", detail: `Signed in${s.method ? ` with ${s.method}` : ""}${s.plan ? ` (${s.plan})` : ""}.` };
  if (s.auth === "signed-out") return { ...base, state: "needs-signin", signin, detail: "Signed out. Run the command below in your own Terminal." };
  // `unknown`: a CLI with no status command can't be asked, so installed is as far as Belay can see. Say so and point at the test call.
  if (!def.status) return { ...base, state: "ready", detail: "Installed. This CLI has no sign-in check, so use Test to see if it answers." };
  return { ...base, state: "error", signin, detail: "Belay couldn't read this CLI's sign-in status. Use Test, or run the sign-in command in your own Terminal." };
}

function customRow(a: CustomAgent, d: SetupDeps): ProviderSetup {
  const program = a.command[0] ?? "";
  const path = d.resolveCommand(program);
  const base = { id: a.id, kind: "acp-custom" as const, name: a.name, version: null, install: null, signin: null };
  return path
    ? { ...base, path, state: "ready", detail: `Starts with: ${a.command.join(" ")}` }
    : { ...base, path: null, state: "not-installed", detail: `The command "${program}" was not found on this computer.` };
}

async function apiRow(p: Provider, d: SetupDeps): Promise<ProviderSetup> {
  const base = { id: p.id, kind: "api-key" as const, name: p.name, version: null, path: null, install: null, signin: null };
  const r = await d.probe(p).catch((): Result<string[]> => ({ ok: false, why: "the check failed" }));
  if (r.ok) return { ...base, state: "ready", detail: `${p.baseUrl} answered with ${r.value.length} model${r.value.length === 1 ? "" : "s"}.` };
  if (/refused the key|needs an api key/i.test(r.why)) return { ...base, state: "needs-signin", detail: `The address ${p.baseUrl} refused the key. Remove it and add it again with the right key in Settings > Agents.` };
  return { ...base, state: "error", detail: `${p.baseUrl}: ${r.why}` };
}

export async function buildSetup(d: SetupDeps): Promise<ProviderSetup[]> {
  const [rows, api] = await Promise.all([d.engines(), Promise.all(d.providers().map((p) => apiRow(p, d)))]);
  return [...rows.map(cliRow), ...d.custom().map((a) => customRow(a, d)), ...api];
}
