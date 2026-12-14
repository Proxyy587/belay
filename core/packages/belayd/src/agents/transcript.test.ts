import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Transcripts } from "./transcript";

test("a 'continued on another agent' note stays in the history after a restart", () => {
  const file = join(mkdtempSync(join(tmpdir(), "tr-")), "t.json");
  const t = new Transcripts(file);
  t.user("w", "hello");
  t.event("w", { kind: "resumed", message: "Claude is signed out. Belay sent your message to opencode instead.", continuedOn: { engine: "opencode" as any, name: "opencode" } });
  t.event("w", { kind: "text", text: "hi from opencode" });
  t.event("w", { kind: "done", reason: "end", message: null } as any);
  const again = new Transcripts(file).lines("w");
  expect(again.map((l) => l.text)).toEqual(["hello", "Claude is signed out. Belay sent your message to opencode instead.", "hi from opencode"]);
});
