// Remote access as one service: the paired-device store, the listener, the config file and the list of cards waiting (ADR 0039).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentEvent, RemoteCard, RemoteWorkspace } from "@belay/protocol";
import { Devices } from "./devices";
import { RemoteListener } from "./listener";

export interface RemoteConfig { enabled: boolean; host: string; port: number }
export const DEFAULT_REMOTE: RemoteConfig = { enabled: false, host: "127.0.0.1", port: 7878 };

export interface RemoteServiceDeps {
  stateDir: string;
  workspaces(): RemoteWorkspace[];
  /** Resolve a card through the same path as the app's own answer. False: it is no longer waiting. */
  approve(workspaceId: string, id: string, optionId: string): boolean;
  /** Tell the app the state changed. */
  changed(): void;
  /** Start listening now regardless of the file (`belayd --headless --listen`). */
  override?: RemoteConfig;
}

const CARD_TTL_MS = 10 * 60_000;

export class RemoteService {
  readonly devices: Devices;
  private listener: RemoteListener;
  private cfg: RemoteConfig;
  private error: string | null = null;
  private waiting = new Map<string, RemoteCard & { at: number }>();
  private file: string;

  constructor(private d: RemoteServiceDeps) {
    this.file = join(d.stateDir, "remote.json");
    this.devices = new Devices(join(d.stateDir, "devices.json"));
    this.listener = new RemoteListener(this.devices, {
      workspaces: () => d.workspaces(),
      cards: () => this.cards(),
      answer: (w, id, o) => this.answer(w, id, o),
      changed: () => d.changed(),
    });
    let saved: Partial<RemoteConfig> = {};
    if (existsSync(this.file)) { try { saved = JSON.parse(readFileSync(this.file, "utf8")); } catch { saved = {}; } }
    this.cfg = d.override ?? { ...DEFAULT_REMOTE, ...saved };
    if (this.cfg.enabled) this.listen();
  }

  private listen() {
    try { this.listener.start(this.cfg.host, this.cfg.port); this.error = null; }
    catch (e) { this.error = `could not listen on ${this.cfg.host}:${this.cfg.port}: ${(e as Error).message}`.slice(0, 280); }
  }

  /** The agent events belayd already pushes; approvals are remembered until resolved. */
  observe(workspaceId: string, ev: AgentEvent) {
    if (ev.kind === "approval") this.waiting.set(`${workspaceId}:${ev.id}`, { workspaceId, id: ev.id, title: ev.title, detail: ev.detail?.slice(0, 2000) ?? null, options: ev.options, at: Date.now() });
    else if (ev.kind === "approval.resolved") this.waiting.delete(`${workspaceId}:${ev.id}`);
  }

  cards(): RemoteCard[] {
    const now = Date.now();
    for (const [k, c] of this.waiting) if (now - c.at > CARD_TTL_MS) this.waiting.delete(k);
    return [...this.waiting.values()].map(({ at: _at, ...c }) => c);
  }

  private answer(workspaceId: string, id: string, optionId: string): { ok: boolean; why: string | null } {
    const key = `${workspaceId}:${id}`;
    const card = this.waiting.get(key);
    if (!card) return { ok: false, why: "that card is not waiting" };
    if (!card.options.some((o) => o.id === optionId)) return { ok: false, why: "not one of the card's options" };
    if (!this.d.approve(workspaceId, id, optionId)) { this.waiting.delete(key); return { ok: false, why: "that card is no longer waiting" }; }
    this.waiting.delete(key);
    return { ok: true, why: null };
  }

  state() {
    return { type: "remote.state" as const, enabled: this.cfg.enabled, host: this.cfg.host, port: this.cfg.port, listening: this.listener.address, error: this.error, devices: this.devices.devices(), pairing: this.devices.pairing() };
  }

  configure(c: RemoteConfig) {
    this.cfg = c;
    this.listener.stop();
    if (c.enabled) this.listen(); else this.error = null;
    try { writeFileSync(this.file, JSON.stringify(c), { mode: 0o600 }); } catch { /* the setting just does not persist */ }
  }

  startPairing() { return this.devices.startPairing(); }
  revoke(id: string): boolean { const ok = this.devices.revoke(id); if (ok) this.listener.kick(id); return ok; }
  close() { this.listener.stop(); }
}
