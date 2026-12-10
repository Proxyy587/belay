// The vault tools. A buddy can LIST the logins (names, sites, user names: never a secret), FILL one into the page it has open, ask the user
// for a secret with a card (`request_secret`), or ask the user to sign in themselves (`request_signin`). Belay types a value itself through the
// browser; the value is never in a tool result, never in the agent's context, never in a log. Every fill asks first, and is refused when the
// open page is not the site the login was saved for (a page cannot talk an agent into typing your password somewhere else, ADR 0011).
// A login may hold a 1Password reference (op://...) instead of a value: the user's own `op` resolves it at the moment of the fill.
import type { Vault } from "../vault/vault";
import { VaultName } from "@belay/protocol";
import { hostMatches, siteOf } from "../vault/vault";
import type { OnePassword } from "../vault/onepassword";
import type { SecretRequests } from "../vault/requests";
import type { Browser } from "./browser";
import { checkUrl } from "./browser";
import type { PaneBridge } from "./pane";
import { ToolError, bool, need, str, type ToolDef } from "./host";

export function vaultTools(d: { vault: Vault; browser: Browser; requests?: SecretRequests; pane?: PaneBridge; op?: OnePassword }): ToolDef[] {
  const describe = (r: ReturnType<Vault["list"]>[number]) => {
    const where = r.site ? r.site : "secret, not tied to a website";
    const user = r.username ? ` (user ${r.username})` : "";
    const ref = r.reference ? (d.op?.available() ? " [1Password reference]" : " [1Password reference; op is not installed]") : "";
    return `${r.name}: ${where}${user}${ref}`;
  };
  const tools: ToolDef[] = [
    {
      name: "vault_list", reach: "vault",
      description: "List the logins and secrets the user saved for you to use: name, website and user name. You can never read a password; use vault_fill to type one into a page.",
      props: {},
      async run() {
        const rows = d.vault.list();
        return { text: rows.length ? rows.map(describe).join("\n") : "The vault is empty. The user can add a login in Belay's settings, Data, or you can ask for a secret with request_secret." };
      },
    },
    {
      name: "vault_fill", reach: "vault",
      description: "Type a saved login's user name or password into a field on the page you have open (browser_open first). You never see the value. It only works on the website that login was saved for, and the user is asked each time.",
      props: {
        name: { type: "string", description: "The login's name from vault_list." },
        part: { type: "string", description: "What to type.", enum: ["username", "password"] },
        selector: { type: "string", description: "CSS selector of the field." },
        submit: { type: "boolean", description: "Press Return after typing." },
      },
      required: ["name", "part", "selector"],
      async run(a, ctx) {
        const name = need(a, "name", 60);
        const part = str(a, "part", 12) === "username" ? "username" : "password";
        const selector = need(a, "selector", 500);
        const entry = d.vault.get(name);
        if (!entry) throw new ToolError("There is no saved login with that name. vault_list shows them.");
        if (!entry.site) throw new ToolError(`"${entry.name}" is a plain secret, not a login for a website, so it cannot be typed into a page.`);
        if (!d.browser.hasTab(ctx.thread)) throw new ToolError("No page is open. browser_open the login page first.");
        const t = await d.browser.tab(ctx.thread);
        const host = String(await d.browser.eval(t, "location.hostname")).toLowerCase();
        if (!hostMatches(entry.site, host)) throw new ToolError(`The page is on ${host || "no website"}, but "${entry.name}" is saved for ${entry.site}. Nothing was typed.`);
        if (part === "username" && !entry.username) throw new ToolError("That login has no user name saved.");
        if (!(await ctx.ask({ title: `Use saved login "${entry.name}" on ${host}`, detail: `Types the saved ${part} into ${selector}. You are not shown it and neither is the agent.` }))) throw new ToolError("The user did not allow using that login.");
        let value: string | null = part === "username" ? entry.username : d.vault.reveal(entry.name);
        if (part === "password" && entry.reference) {
          if (!d.op) throw new ToolError("This item is a 1Password reference, but 1Password is not set up in this build.");
          const got = await d.op.read(value ?? "");
          if (!got.ok) throw new ToolError(got.why);
          value = got.value;
        }
        if (!value) throw new ToolError("That login could not be read. Save it again in settings.");
        const ok = await d.browser.eval(t, `(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return false; e.focus(); if (e.select) e.select(); return true; })()`);
        if (!ok) throw new ToolError("No field matches that selector.");
        await d.browser.cmd(t, "Input.insertText", { text: value });
        if (bool(a, "submit")) for (const type of ["keyDown", "keyUp"]) await d.browser.cmd(t, "Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined });
        d.vault.used(entry.name);
        ctx.note("vault", `Used login ${entry.name}`, `${part} on ${host}`);
        return { text: `Typed the saved ${part} for "${entry.name}" into the field. It was not shown to you.` };
      },
    },
  ];
  if (d.requests) {
    const requests = d.requests;
    tools.push(
      {
        name: "request_secret", reach: "vault",
        description: "Ask the user for a secret you need (an API key, a token) with a card in the chat. The user types it into Belay's vault; you never receive it. The result only says it was stored as NAME. Say plainly why you need it.",
        props: {
          name: { type: "string", description: "A short name to save it under, like \"stripe key\" (letters, numbers, spaces, . _ -)." },
          why: { type: "string", description: "One sentence for the user: what it is for." },
          site: { type: "string", description: "Optional: the website it belongs to, like github.com." },
        },
        required: ["name", "why"],
        async run(a, ctx) {
          const name = need(a, "name", 40).trim();
          if (!VaultName.safeParse(name).success) throw new ToolError("The name may use letters, numbers, spaces and . _ - (up to 40 characters, starting with a letter or number).");
          const siteRaw = str(a, "site", 200)?.trim();
          let site = "";
          if (siteRaw) { const s = siteOf(siteRaw); if (!s) throw new ToolError("That is not a website address."); site = s; }
          const out = await requests.ask(ctx.thread, { kind: "secret", name, why: need(a, "why", 300).trim(), site });
          if (out.kind === "stored") { ctx.note("vault", `Secret saved as ${out.name}`, "The agent cannot read it"); return { text: `Stored as "${out.name}". You cannot read it; ask the user to use it where it is needed.` }; }
          if (out.kind === "timeout") throw new ToolError("The user did not answer the request for a secret. Carry on without it or ask in the chat.");
          throw new ToolError("The user did not give a secret. Carry on without it, or ask in the chat what to do instead.");
        },
      },
      {
        name: "request_signin", reach: "vault",
        description: "Ask the user to sign in to a website themselves. A card in the chat opens the browser pane at the address; when the user presses Done you continue (check with browser_read). You never see what they type. Use it for any login you cannot or should not do yourself.",
        props: {
          url: { type: "string", description: "The sign-in page, http or https." },
          why: { type: "string", description: "One sentence for the user: what you need to be signed in for." },
        },
        required: ["url", "why"],
        async run(a, ctx) {
          const u = checkUrl(need(a, "url", 2000));
          const canPane = !!d.pane && d.pane.canDrive(ctx.thread);
          // The pane is the user's while they sign in, so the agent does not act in it.
          if (canPane) d.pane!.setControl(ctx.thread, "user");
          try {
            const out = await requests.ask(ctx.thread, { kind: "signin", url: u.href, why: need(a, "why", 300).trim() });
            if (out.kind === "done") { ctx.note("vault", `Signed in on ${u.host}`, "By the user"); return { text: `The user says they have signed in on ${u.host}. Use browser_read to check the page before you carry on.` }; }
            if (out.kind === "timeout") throw new ToolError("The user did not answer the sign-in request. Carry on without it or ask in the chat.");
            throw new ToolError("The user did not sign in. Carry on without it, or ask in the chat what to do instead.");
          } finally {
            if (canPane) d.pane!.setControl(ctx.thread, "agent");
          }
        },
      },
    );
  }
  return tools;
}

