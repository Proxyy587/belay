import { describe, expect, test } from "bun:test";
import { handle, serve } from "./mcp";

const exec = async (argv: string[]) => ({ code: 0, text: JSON.stringify({ ok: true, argv }) });

describe("belay mcp", () => {
  test("initialize, list and call", async () => {
    const init: any = await handle({ id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }, exec);
    expect(init.result.serverInfo.name).toBe("belay");
    const list: any = await handle({ id: 2, method: "tools/list" }, exec);
    const names = list.result.tools.map((t: any) => t.name);
    expect(names).toEqual(["belay_status", "belay_agents", "belay_workspaces", "belay_create_workspace", "belay_send", "belay_wait", "belay_replies", "belay_ports", "belay_terminals", "belay_archive_workspace", "belay_orchestrate_spawn", "belay_orchestrate_wait", "belay_orchestrate_result", "belay_workflow_run", "belay_workflow_status"]);
    const call: any = await handle({ id: 3, method: "tools/call", params: { name: "belay_send", arguments: { workspace: "ws-1", text: "hello there", agent: "claude" } } }, exec);
    expect(JSON.parse(call.result.content[0].text).argv).toEqual(["send", "--agent", "claude", "--", "ws-1", "hello there"]);
    expect(call.result.isError).toBe(false);
  });
  test("bad calls are errors, never run, and notifications get no answer", async () => {
    let ran = 0;
    const counting = async (a: string[]) => { ran++; return exec(a); };
    expect(await handle({ method: "notifications/initialized" }, counting)).toBeNull();
    const missing: any = await handle({ id: 1, method: "tools/call", params: { name: "belay_send", arguments: { workspace: "ws-1" } } }, counting);
    expect(missing.result.isError).toBe(true);
    const unknown: any = await handle({ id: 2, method: "tools/call", params: { name: "rm_rf", arguments: {} } }, counting);
    expect(unknown.error.code).toBe(-32602);
    const badUntil: any = await handle({ id: 3, method: "tools/call", params: { name: "belay_wait", arguments: { workspace: "w", until: "never" } } }, counting);
    expect(badUntil.result.isError).toBe(true);
    expect(((await handle({ id: 4, method: "nope" }, counting)) as any).error.code).toBe(-32601);
    expect(ran).toBe(0);
  });
  test("arguments cannot smuggle options: a value that looks like a flag stays one argument", async () => {
    const seen: string[][] = [];
    await handle({ id: 1, method: "tools/call", params: { name: "belay_send", arguments: { workspace: "ws-1", text: "--socket /tmp/evil" } } }, async (a) => { seen.push(a); return { code: 0, text: "{}" }; });
    expect(seen[0]).toEqual(["send", "--", "ws-1", "--socket /tmp/evil"]);
  });
  test("through the real CLI a flag-looking message is text, not an option", async () => {
    const out: string[] = [];
    await serve({ out: () => {}, err: () => {}, readStdin: async () => "", env: { BELAY_SOCKET: "/nonexistent/belayd.sock" }, input: (async function* () { yield '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"belay_send","arguments":{"workspace":"ws-1","text":"--socket /tmp/evil"}}}\n'; })(), write: (x) => out.push(x) });
    const text = JSON.parse(out[0]!).result.content[0].text;
    expect(text).toContain("not-running");
    expect(text).not.toContain("unknown option");
  });
  test("a wait that times out or is blocked is a result, not a failure", async () => {
    const r: any = await handle({ id: 1, method: "tools/call", params: { name: "belay_wait", arguments: { workspace: "w", until: "settled" } } }, async () => ({ code: 4, text: "{}" }));
    expect(r.result.isError).toBe(false);
  });
  test("serve over a stream, with Belay not running", async () => {
    const out: string[] = [];
    const lines = ['{"jsonrpc":"2.0","id":1,"method":"initialize"}\n', "not json\n", '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"belay_status","arguments":{}}}\n'];
    await serve({ out: () => {}, err: () => {}, readStdin: async () => "", env: { BELAY_SOCKET: "/nonexistent/belayd.sock" }, input: (async function* () { for (const l of lines) yield l; })(), write: (s) => out.push(s) });
    const msgs = out.map((l) => JSON.parse(l));
    expect(msgs[0].result.serverInfo.name).toBe("belay");
    expect(msgs[1].error.code).toBe(-32700);
    expect(msgs[2].result.isError).toBe(true);
    expect(msgs[2].result.content[0].text).toContain("not running");
  });
});
