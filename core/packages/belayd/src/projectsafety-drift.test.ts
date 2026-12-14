// Drift guard for T-40/T-41: the Swift DTOs in ProjectSafetyStore.swift mirror the zod shapes by hand; a renamed field fails here.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EnvPlan, InstallPlan, ProjectPolicy, WorktreeRow, PolicyEvent, WorktreeEvent } from "@belay/protocol";

const swift = readFileSync(join(import.meta.dir, "../../../../apps/mac/Sources/Belay/MacBridge/ProjectSafetyStore.swift"), "utf8");
function fields(name: string): string[] {
  const start = swift.indexOf(`struct ${name}`);
  const open = swift.indexOf("{", start);
  let depth = 0, end = open;
  for (; end < swift.length; end++) { if (swift[end] === "{") depth++; else if (swift[end] === "}" && --depth === 0) break; }
  const out: string[] = [];
  for (const line of swift.slice(open + 1, end).split("\n")) {
    if (/^\s{8,}/.test(line)) continue; // inside a computed property or nested type
    const m = /^\s*(?:let|var)\s+(.+)$/.exec(line);
    if (!m || m[1]!.includes("{")) continue;
    for (const part of m[1]!.split(/[;,]/)) { const n = /^\s*(?:(?:let|var)\s+)?(\w+)\s*[:=]/.exec(part); if (n) out.push(n[1]!); }
  }
  return out.sort();
}
const keys = (z: { shape: Record<string, unknown> }) => Object.keys(z.shape).sort();

test("policy and worktree DTOs match the protocol", () => {
  expect(fields("ProjectPolicyDTO")).toEqual(keys(ProjectPolicy));
  expect(fields("InstallPlanDTO")).toEqual(keys(InstallPlan));
  expect(fields("EnvPlanDTO")).toEqual(keys(EnvPlan));
  expect(fields("WorktreeRowDTO")).toEqual(keys(WorktreeRow));
});
test("every reply type the store reads exists in the protocol", () => {
  const known = new Set([...PolicyEvent.options, ...WorktreeEvent.options].map((o) => o.shape.type.value as string));
  for (const m of swift.matchAll(/case ((?:"[a-z]+\.[a-z.]+"(?:, )?)+):/g)) for (const t of m[1]!.matchAll(/"([a-z.]+)"/g)) expect([t[1], known.has(t[1]!)]).toEqual([t[1], true]);
});
