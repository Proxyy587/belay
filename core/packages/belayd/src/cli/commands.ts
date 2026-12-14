// One table of every `belay` command: `belay schema` prints it as JSON and `belay completion` builds shell scripts from it, so
// neither can drift from the other. (run.ts still owns what each command does; a test checks every row is handled.)

export interface Cmd {
  /** Words that select the command, e.g. ["workspaces", "list"]. */
  path: string[];
  summary: string;
  args: string[];
  flags: { name: string; value?: string; help: string }[];
  /** Raises a card in the Belay app first (unanswered is a no). */
  asks: boolean;
}

const f = (name: string, help: string, value?: string) => ({ name, help, ...(value ? { value } : {}) });

export const COMMANDS: Cmd[] = [
  { path: ["status"], summary: "is Belay running, and how busy is it", args: [], flags: [], asks: false },
  { path: ["agents", "list"], summary: "agents on this Mac, and the sessions in them", args: [], flags: [], asks: false },
  { path: ["workspaces", "list"], summary: "list workspaces", args: [], flags: [f("archived", "include archived ones")], asks: false },
  { path: ["workspaces", "create"], summary: "start a workspace in a project", args: ["project", "title"], flags: [f("base", "base branch", "branch")], asks: true },
  { path: ["workspaces", "archive"], summary: "archive a workspace", args: ["workspace"], flags: [f("remove-worktree", "also delete its copy of the files")], asks: true },
  { path: ["send"], summary: "message the workspace's agent (- reads stdin)", args: ["workspace", "text"], flags: [f("agent", "which agent answers", "id")], asks: true },
  { path: ["wait"], summary: "hold until the agent settles or is blocked", args: ["workspace"], flags: [f("until", "settled or blocked", "settled|blocked"), f("timeout", "seconds, 1 to 86400", "seconds")], asks: false },
  { path: ["replies"], summary: "print the agent's last reply (the one command that prints agent text)", args: ["workspace"], flags: [f("last", "how many replies, 1 to 50", "n")], asks: false },
  { path: ["terminals", "list"], summary: "terminals open in a workspace", args: ["workspace"], flags: [], asks: false },
  { path: ["terminals", "read"], summary: "what a terminal shows now", args: ["workspace", "terminal"], flags: [f("lines", "last n lines, 1 to 400", "n")], asks: false },
  { path: ["terminals", "send"], summary: "type a command into a terminal", args: ["workspace", "terminal", "text"], flags: [f("no-enter", "type without pressing Return")], asks: true },
  { path: ["ports"], summary: "dev servers a workspace has running", args: ["workspace"], flags: [], asks: false },
  { path: ["scripts", "run"], summary: "run the project's setup, run or teardown script", args: ["workspace", "name"], flags: [], asks: true },
  { path: ["workflow", "run"], summary: "run a multi-step workflow file (JSON or Markdown)", args: ["file"], flags: [f("format", "json or markdown (default: by extension)", "json|markdown")], asks: true },
  { path: ["workflow", "list"], summary: "list workflow runs", args: [], flags: [], asks: false },
  { path: ["workflow", "status"], summary: "steps and log of one run", args: ["run"], flags: [], asks: false },
  { path: ["workflow", "cancel"], summary: "stop a live run", args: ["run"], flags: [], asks: false },
  { path: ["orchestrate", "spawn"], summary: "start a buddy worker (it keeps its own approval level)", args: ["buddy", "prompt"], flags: [f("level", "lower the worker's level for this job", "ask|edits|full")], asks: true },
  { path: ["orchestrate", "wait"], summary: "hold until the workers' runs end", args: ["run"], flags: [f("timeout", "seconds, 1 to 86400", "seconds")], asks: false },
  { path: ["orchestrate", "result"], summary: "a worker's output (prints agent text)", args: ["run"], flags: [], asks: false },
  { path: ["service", "install"], summary: "write a launchd user agent for belayd --headless (shows it first)", args: [], flags: [f("yes", "write it after you read it"), f("listen", "host:port for paired devices", "host:port")], asks: false },
  { path: ["service", "uninstall"], summary: "remove the launchd agent Belay wrote", args: [], flags: [], asks: false },
  { path: ["service", "status"], summary: "is the launchd agent installed and loaded", args: [], flags: [], asks: false },
  { path: ["doctor"], summary: "check agents, providers, ports and saved data, and say how to fix each problem", args: [], flags: [], asks: false },
  { path: ["pack", "import"], summary: "install a team from one Markdown file (shows what it would add first)", args: ["file"], flags: [f("yes", "install it after you read the preview")], asks: false },
  { path: ["pack", "export"], summary: "write buddies (or the whole crew) to a team file, secrets and paths stripped", args: ["file", "buddy..."], flags: [f("name", "the team's name", "name")], asks: false },
  { path: ["completion"], summary: "print a shell completion script", args: ["zsh|bash|fish"], flags: [], asks: false },
  { path: ["schema"], summary: "print every command as JSON", args: [], flags: [], asks: false },
  { path: ["mcp"], summary: "serve these commands to another agent over MCP (stdio)", args: [], flags: [], asks: false },
];

export const GLOBAL_FLAGS = [f("json", "machine output"), f("socket", "belayd socket path", "path"), f("help", "usage"), f("version", "version")];

export function schema(version: string) {
  return { name: "belay", version, protocol: 1, globalFlags: GLOBAL_FLAGS, commands: COMMANDS.map((c) => ({ command: c.path.join(" "), ...c })) };
}

const tops = () => [...new Set(COMMANDS.map((c) => c.path[0]!))];
const subs = (top: string) => COMMANDS.filter((c) => c.path[0] === top && c.path.length > 1).map((c) => c.path[1]!);
const q = (s: string) => s.replace(/'/g, `'\\''`).replace(/:/g, "\\:");
const allFlags = () => [...new Set([...GLOBAL_FLAGS, ...COMMANDS.flatMap((c) => c.flags)].map((x) => x.name))];

export function completion(shell: string): string | null {
  const groups = tops().filter((t) => subs(t).length);
  if (shell === "zsh") {
    const lines = [
      "#compdef belay",
      "# belay completion for zsh. Add to ~/.zshrc:  source <(belay completion zsh)",
      "_belay() {",
      "  local -a commands",
      "  commands=(",
      ...COMMANDS.filter((c) => c.path.length === 1 || !groups.includes(c.path[0]!)).map((c) => `    '${q(c.path[0]!)}:${q(c.summary)}'`),
      ...groups.map((g) => `    '${g}:${g} commands'`),
      "  )",
      "  if (( CURRENT == 2 )); then _describe 'command' commands; return; fi",
      "  case ${words[2]} in",
      ...groups.map((g) => `    ${g}) if (( CURRENT == 3 )); then compadd -- ${subs(g).join(" ")}; return; fi ;;`),
      "    completion) compadd -- zsh bash fish; return ;;",
      "  esac",
      `  compadd -- ${allFlags().map((x) => `--${x}`).join(" ")}`,
      "}",
      "if [[ -n ${ZSH_VERSION-} ]]; then compdef _belay belay 2>/dev/null || true; fi",
    ];
    return lines.join("\n");
  }
  if (shell === "bash") {
    return [
      "# belay completion for bash. Add to ~/.bashrc:  source <(belay completion bash)",
      "_belay() {",
      '  local cur="${COMP_WORDS[COMP_CWORD]}" first="${COMP_WORDS[1]}"',
      "  if [ \"$COMP_CWORD\" -eq 1 ]; then COMPREPLY=($(compgen -W \"" + tops().join(" ") + "\" -- \"$cur\")); return; fi",
      "  if [ \"$COMP_CWORD\" -eq 2 ]; then",
      "    case \"$first\" in",
      ...groups.map((g) => `      ${g}) COMPREPLY=($(compgen -W "${subs(g).join(" ")}" -- "$cur")); return ;;`),
      '      completion) COMPREPLY=($(compgen -W "zsh bash fish" -- "$cur")); return ;;',
      "    esac",
      "  fi",
      `  COMPREPLY=($(compgen -W "${allFlags().map((x) => `--${x}`).join(" ")}" -- "$cur"))`,
      "}",
      "complete -F _belay belay",
    ].join("\n");
  }
  if (shell === "fish") {
    const out = ["# belay completion for fish. Save to ~/.config/fish/completions/belay.fish:  belay completion fish > ~/.config/fish/completions/belay.fish", "complete -c belay -f"];
    for (const t of tops()) {
      const c = COMMANDS.find((x) => x.path[0] === t)!;
      out.push(`complete -c belay -n '__fish_use_subcommand' -a ${t} -d '${q(subs(t).length ? `${t} commands` : c.summary).replace(/\\:/g, ":")}'`);
      for (const s of subs(t)) out.push(`complete -c belay -n '__fish_seen_subcommand_from ${t}; and not __fish_seen_subcommand_from ${subs(t).join(" ")}' -a ${s}`);
    }
    out.push(`complete -c belay -n '__fish_seen_subcommand_from completion' -a 'zsh bash fish'`);
    for (const x of allFlags()) out.push(`complete -c belay -l ${x}`);
    return out.join("\n");
  }
  return null;
}
