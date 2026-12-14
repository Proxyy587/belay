// The webhook: an HTTP listener on a 0600 Unix socket (no TCP port, ADR 0006/0034). Anything that can reach the socket can already
// read the user's files, so the per-automation bearer secret is the second lock: it keeps one local program from firing another's
// automation. Bodies are capped, the payload is never trusted, and a run started here asks like any other.
import { chmodSync, existsSync, lstatSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname } from "node:path";
import type { Automations } from "./service";
import type { Headers } from "./sources";

export const MAX_BODY = 256 * 1024;

export function startWebhook(svc: Automations, socketPath: string, maxBody = MAX_BODY) {
  mkdirSync(dirname(socketPath), { recursive: true, mode: 0o700 });
  if (existsSync(socketPath)) {
    if (!lstatSync(socketPath).isSocket()) throw new Error(`${socketPath} exists and is not a socket`);
    unlinkSync(socketPath);
  }
  const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const server = Bun.serve({
    unix: socketPath,
    maxRequestBodySize: maxBody,
    async fetch(req) {
      const url = new URL(req.url);
      const m = url.pathname.match(/^\/hook\/(au-[a-z0-9]{6})$/);
      if (!m) return json(404, { error: "not found" });
      if (req.method !== "POST") return json(405, { error: "use POST" });
      const id = m[1]!;
      const auth = req.headers.get("authorization");
      const bearer = auth?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
      // A bearer is checked before the body is read: a caller without the secret learns nothing and costs nothing. A caller with no
      // bearer may instead sign the body (what GitHub, Linear and Sentry send); that needs the body, so it is read under the same cap.
      if (bearer && !svc.authorize(id, bearer)) { svc.logDelivery(id, { status: 401, event: null, note: "bad or missing secret", runId: null }); return json(401, { error: "bad or missing bearer secret" }); }
      const declared = Number(req.headers.get("content-length") ?? "0");
      if (declared > maxBody) { svc.logDelivery(id, { status: 413, event: null, note: "body too large", runId: null }); return json(413, { error: `body is over ${maxBody} bytes` }); }
      let buf: ArrayBuffer;
      try { buf = await req.arrayBuffer(); } catch { return json(413, { error: "body too large" }); }
      if (buf.byteLength > maxBody) return json(413, { error: `body is over ${maxBody} bytes` });
      const raw = new TextDecoder().decode(buf);
      let body: unknown = null;
      try { body = raw.trim() ? JSON.parse(raw) : null; } catch { body = null; }
      const headers: Headers = {};
      req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      const declaredEvent = req.headers.get("x-belay-event") ?? url.searchParams.get("event");
      const incoming = { headers, declared: declaredEvent, body, raw };
      // A signature that was sent must be right, even next to a good bearer; without a bearer it is the only proof.
      const sig = svc.verify(id, incoming);
      if (sig === "invalid" || (!bearer && sig !== "valid")) svc.logDelivery(id, { status: 401, event: declaredEvent, note: sig === "invalid" ? "signature did not match" : "no secret or signature", runId: null });
      if (sig === "invalid" || (!bearer && sig !== "valid")) return json(401, { error: "bad or missing bearer secret or signature" });
      const r = await svc.deliver(id, incoming);
      const res = json(r.status, r.body);
      if (r.status === 429) res.headers.set("retry-after", String(r.body.retryAfter ?? 60));
      return res;
    },
  });
  chmodSync(socketPath, 0o600);
  return { socketPath, stop() { server.stop(true); if (existsSync(socketPath)) unlinkSync(socketPath); } };
}
