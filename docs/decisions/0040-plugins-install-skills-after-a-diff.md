# 0040: Plugins install skills into an agent's folder only after a diff, and remove only what they added

- **Status:** accepted (2026-12-10, B-057, first slice)
- **Context:**
  - Users want to add skills to Claude Code or Codex from a folder or a git repository without hand-copying files. Editing an agent's configuration is sensitive: a skill can tell the agent to run commands, and a plugin may ship scripts.
  - ADR 0004 (never touch credentials) and ADR 0035 (preview a diff, write only marked entries) already set the pattern.
- **Decision:**
  1. **A plugin is a folder or git repository.** `belay-plugin.json` (`name`, `version`, `description`, `skills: [{name, path}]`), or a `SKILL.md` at the root, or `skills/<name>/SKILL.md`. Skill and plugin names are lowercase letters, digits, `.`, `_`, `-`.
  2. **Sources:** a local folder, or `https://`, `ssh://` or `git@host:` URLs. `ext::`, `file://` and every other transport are refused. The only program Belay runs is `git clone --depth 1 --no-recurse-submodules` with hooks disabled, to fetch. Nothing in a plugin is ever run, installed, or built.
  3. **Snapshot, plan, confirm.** The source is copied into Belay's own cache first. The plan lists every file and every destination and shows a new-file diff; its hash covers file contents and targets. `plugin.install` and `plugin.enable` must carry the plan id the person saw; if the content changed, they are refused.
  4. **Where it writes:** `~/.claude/skills/<skill>/` for Claude Code and `~/.codex/skills/<skill>/` for Codex (UNVERIFIED that Codex reads it; the preview says so). Nothing else is created or edited: no settings or hook files.
  5. **Clean removal.** Each installed skill folder carries `.belay-plugin.json` naming the plugin. Disable and remove delete only folders with that marker for that plugin. A skill folder that exists without Belay's marker is never overwritten or deleted, and install is refused (all or nothing). Symbolic links, paths that leave the plugin folder, over 200 files or 5 MB are refused. Executable files are flagged in the preview.
  6. **Per agent toggle.** Enabling for another agent shows its own plan first; disabling removes that agent's copy and keeps the others.
- **Consequences:**
  - The person is the only gate; there is no "trusted publisher" list yet, and no catalog or search (a hosted catalog needs its own ADR).
  - A skill is text the agent may follow, so a malicious plugin can still steer an agent. The diff is the defence, and the agent's own approval cards still apply to what it then tries to do.
  - UNVERIFIED: that Claude Code loads skills from the copied folders on a real run, the Codex folder, a real git clone over the network (tests inject the clone), the Plugins page by eye.
