import "./style.css";
import { apply, initial, say, select, sendRequest, type State } from "./model";
import { connect } from "./transport";

// brand/buddies/smooth/<sprite>.svg, inlined at build time.
const sprites = import.meta.glob("../../../brand/buddies/smooth/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sprite = (key: string) => Object.entries(sprites).find(([p]) => p.endsWith(`/${key}.svg`))?.[1] ?? "";

const STATE_WORDS: Record<string, string> = { idle: "Idle", working: "Working", waiting: "Waiting for you", done: "Done", error: "Error", paused: "Paused" };

let s: State = initial();
const t = await connect();
const app = document.getElementById("app")!;
let draft = "";

t.onStatus((c) => { s = { ...s, connected: c }; if (c) { t.send("crew.list"); if (s.selected) t.send("agent.history", { workspaceId: s.selected }); } render(); });
t.onMessage((m) => {
  const before = s.selected;
  s = apply(s, m);
  if (s.selected && s.selected !== before && !s.threads[s.selected]) t.send("agent.history", { workspaceId: s.selected });
  render();
});

function esc(x: string) { return x.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!); }

function render() {
  const sel = s.buddies.find((b) => b.id === s.selected);
  const lines = (s.selected && s.threads[s.selected]) || [];
  const keep = document.getElementById("composer") as HTMLTextAreaElement | null;
  if (keep) draft = keep.value;
  const hadFocus = document.activeElement === keep;
  app.innerHTML = `
  <aside aria-label="Buddies">
    <h2>Buddies</h2>
    <ul>${s.buddies.map((b) => {
      const st = s.states[b.id] ?? "idle";
      return `<li><button class="buddy" data-id="${b.id}" aria-pressed="${b.id === s.selected}">
        <span class="sprite" aria-hidden="true">${sprite(b.sprite)}</span>
        <span class="who"><span class="name">${esc(b.name)}</span><span class="job">${esc(b.job)}</span></span>
        <span class="state ${st === "working" ? "live" : ""}">${STATE_WORDS[st] ?? st}</span>
      </button></li>`;
    }).join("")}</ul>
    <p class="conn ${s.connected ? "live" : ""}" id="conn">${s.connected ? "Connected to belayd" : "Not connected to belayd"}</p>
  </aside>
  <main>
    ${sel ? `
    <header><span class="sprite big" aria-hidden="true">${sprite(sel.sprite)}</span><div><h1>${esc(sel.name)}</h1><p>${esc(sel.job)}</p></div></header>
    <div class="log" id="log" role="log">${lines.length ? lines.map((l) => `
      <div class="msg ${l.role}">
        ${l.steps.map((x) => `<div class="step ${x.status}">${esc(x.label)}</div>`).join("")}
        ${l.text ? `<div class="bubble">${esc(l.text)}</div>` : ""}
      </div>`).join("") : `<p class="empty">Nothing said yet.</p>`}
      ${s.busy[sel.id] ? `<div class="msg agent"><div class="step running">Working</div></div>` : ""}
    </div>
    ${s.notice[sel.id] ? `<p class="notice" role="alert">${esc(s.notice[sel.id]!)}</p>` : ""}
    <form id="send"><textarea id="composer" rows="1" placeholder="Message ${esc(sel.name)}" aria-label="Message"></textarea><button type="submit" ${s.busy[sel.id] ? "disabled" : ""}>Send</button></form>
    ` : `<p class="empty">${s.connected ? "No buddies yet." : "Waiting for belayd."}</p>`}
  </main>`;
  const comp = document.getElementById("composer") as HTMLTextAreaElement | null;
  if (comp) { comp.value = draft; if (hadFocus) comp.focus(); }
  const log = document.getElementById("log"); if (log) log.scrollTop = log.scrollHeight;
}

function submit() {
  const comp = document.getElementById("composer") as HTMLTextAreaElement | null;
  const text = comp?.value.trim();
  if (!text || !s.selected || s.busy[s.selected]) return;
  const r = sendRequest(s.selected, text);
  draft = ""; comp!.value = ""; s = say(s, s.selected, text); t.send(r.type, r.data); render();
}

app.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>(".buddy");
  if (!b) return;
  s = select(s, b.dataset.id!);
  t.send("agent.history", { workspaceId: s.selected });
  render();
});
app.addEventListener("submit", (e) => { e.preventDefault(); submit(); });
app.addEventListener("keydown", (e) => {
  const k = e as KeyboardEvent;
  if ((k.target as HTMLElement).id === "composer" && k.key === "Enter" && !k.shiftKey && !k.isComposing) { k.preventDefault(); submit(); }
});

render();
