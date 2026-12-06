// Two tools for the vault. A buddy can LIST the logins (names, sites, user names: never a secret) and FILL one into the page it has
// open. Belay types the value itself through the browser; the value is never in a tool result, never in the agent's context, never in a
// log. Every fill asks first, and is refused when the open page is not the site the login was saved for (a page cannot talk an agent
// into typing your password somewhere else, ADR 0011).
import type { Vault } from "../vault/vault";
import { hostMatches } from "../vault/vault";
import type { Browser } from "./browser";
import { ToolError, bool, need, str, type ToolDef } from "./host";

export function vaultTools(d: { vault: Vault; browser: Browser }): ToolDef[] {
  return [
    {
      name: "vault_list", reach: "vault",
      description: "List the logins the user saved for you to use: name, website and user name. You can never read a password; use vault_fill to type one into a page.",
      props: {},
      async run() {
        const rows = d.vault.list();
        return { text: rows.length ? rows.map((r) => `${r.name}: ${r.site}${r.username ? ` (user ${r.username})` : ""}`).join("\n") : "The vault is empty. The user can add a login in Belay's settings, Data." };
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
        if (!d.browser.hasTab(ctx.thread)) throw new ToolError("No page is open. browser_open the login page first.");
        const t = await d.browser.tab(ctx.thread);
        const host = String(await d.browser.eval(t, "location.hostname")).toLowerCase();
        if (!hostMatches(entry.site, host)) throw new ToolError(`The page is on ${host || "no website"}, but "${entry.name}" is saved for ${entry.site}. Nothing was typed.`);
        if (part === "username" && !entry.username) throw new ToolError("That login has no user name saved.");
        if (!(await ctx.ask({ title: `Use saved login "${entry.name}" on ${host}`, detail: `Types the saved ${part} into ${selector}. You are not shown it and neither is the agent.` }))) throw new ToolError("The user did not allow using that login.");
        const value = part === "username" ? entry.username : d.vault.reveal(entry.name);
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
}
