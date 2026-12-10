// The engines Belay can drive: the user's own CLIs (ADR 0004, 0025). One entry per engine.
import type { AuthState, EngineId } from "@belay/protocol";

export type ExecResult = { code: number; stdout: string; stderr: string };
export type Parsed = { auth: AuthState; method?: string; plan?: string };

export interface EngineDef {
  id: EngineId;
  name: string;
  bins: string[];
  /** Arguments of the CLI's own status command. Absent: Belay can't tell, and says `unknown`. */
  status?: { args: string[]; parse(r: ExecResult): Parsed };
  /** Arguments of the CLI's own sign-in command, run by the user in Terminal. Empty: the CLI signs in on its own first run. */
  login: string[];
  /** Arguments that make the CLI speak the Agent Client Protocol on stdio. Absent: Belay knows of no ACP mode, so no chat. */
  acp?: string[];
  /** Why chat is not offered, when `acp` is absent. Shown to the user. */
  noChat?: string;
  install: { command: string; url: string };
  /** True once the status and login commands were run on a real install. */
  verified: boolean;
}

const unknown: Parsed = { auth: "unknown" };

/** `claude auth status --json` (verified on Claude Code 2.1.311). Only the sign-in method and plan are kept. */
export function parseClaude(r: ExecResult): Parsed {
  try {
    const d = JSON.parse(r.stdout);
    if (typeof d?.loggedIn !== "boolean") return unknown;
    if (!d.loggedIn) return { auth: "signed-out" };
    return {
      auth: "signed-in",
      method: typeof d.authMethod === "string" ? d.authMethod : undefined,
      plan: typeof d.subscriptionType === "string" ? d.subscriptionType : undefined,
    };
  } catch {
    return unknown;
  }
}

/** `codex login status`: UNVERIFIED (Codex isn't installed on the dev Mac). Anything unexpected is `unknown`. */
export function parseCodex(r: ExecResult): Parsed {
  const text = `${r.stdout}\n${r.stderr}`;
  if (/not logged in|logged out/i.test(text)) return { auth: "signed-out" };
  if (r.code === 0 && /logged in/i.test(text)) {
    const m = text.match(/using\s+(chatgpt|an api key|api key)/i);
    return { auth: "signed-in", method: m ? m[1]!.toLowerCase().replace("an ", "") : undefined };
  }
  return unknown;
}

export const ENGINES: EngineDef[] = [
  {
    id: "claude", name: "Claude Code", bins: ["claude"],
    status: { args: ["auth", "status", "--json"], parse: parseClaude },
    login: ["auth", "login"],
    install: { command: "npm install -g @anthropic-ai/claude-code", url: "https://code.claude.com/docs" },
    verified: true,
  },
  {
    id: "codex", name: "Codex", bins: ["codex"],
    status: { args: ["login", "status"], parse: parseCodex },
    login: ["login"],
    install: { command: "npm install -g @openai/codex", url: "https://developers.openai.com/codex" },
    verified: false,
  },
  {
    id: "cursor", name: "Cursor", bins: ["cursor-agent"],
    // UNVERIFIED: Cursor's docs name `agent acp` (the installer also provides `cursor-agent`, assumed to be the same binary).
    acp: ["acp"],
    login: ["login"],
    install: { command: "curl https://cursor.com/install -fsS | bash", url: "https://cursor.com/cli" },
    verified: false,
  },
  {
    id: "antigravity", name: "Antigravity", bins: ["agy"],
    // UNVERIFIED: the Antigravity CLI docs name `agy acp` (sign in once in an interactive `agy`, or `agy acp --login`).
    acp: ["acp"],
    login: ["acp", "--login"],
    install: { command: "See the Antigravity CLI page", url: "https://antigravity.google" },
    verified: false,
  },
  {
    id: "opencode", name: "OpenCode", bins: ["opencode"],
    acp: ["acp"],
    login: ["auth", "login"],
    install: { command: "npm install -g opencode-ai", url: "https://opencode.ai" },
    verified: false,
  },
  {
    id: "gemini", name: "Gemini CLI", bins: ["gemini"],
    // UNVERIFIED: the ACP registry lists `gemini --acp` (older builds used `--experimental-acp`). Sign-in is the CLI's own first run.
    acp: ["--acp"],
    login: [],
    install: { command: "npm install -g @google/gemini-cli", url: "https://geminicli.com" },
    verified: false,
  },
  {
    id: "copilot", name: "GitHub Copilot", bins: ["copilot"],
    // UNVERIFIED: the ACP registry lists `copilot --acp --stdio` (public preview).
    acp: ["--acp", "--stdio"],
    login: ["login"],
    install: { command: "npm install -g @github/copilot", url: "https://github.com/features/copilot/cli" },
    verified: false,
  },
  {
    id: "grok", name: "Grok Build", bins: ["grok"],
    // UNVERIFIED: xAI's docs name `grok agent stdio` and `grok login`.
    acp: ["agent", "stdio"],
    login: ["login"],
    install: { command: "See the Grok Build page", url: "https://x.ai/cli" },
    verified: false,
  },
  {
    id: "amp", name: "Amp", bins: ["amp"],
    // Amp's documented non-interactive path is `amp -x ... --stream-json`, its own format and not ACP. Belay has no adapter for it yet.
    noChat: "Amp has no ACP mode, and its own streaming mode needs an adapter Belay doesn't have yet.",
    login: ["login"],
    install: { command: "npm install -g @sourcegraph/amp", url: "https://ampcode.com" },
    verified: false,
  },
];

/** The ACP arguments of an engine, or undefined when Belay has no way to chat with it. */
export const acpArgs = (id: string): string[] | undefined => ENGINES.find((e) => e.id === id)?.acp;
