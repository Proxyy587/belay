// Small chores for the chore model (B-091): a thread title and a commit message. Each prompt carries only what is listed here (a few of your own
// words, or file names and counts), never file contents. The answers are cleaned to one plain line (or a short message) before they are shown;
// nothing is applied for you.
import type { TranscriptLine } from "@belay/protocol";

const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n));

/** Ask for a title from the first things you said in the thread. */
export function titlePrompt(lines: TranscriptLine[]): string | null {
  const said = lines.filter((l) => l.role === "you").slice(0, 3).map((l) => clip(l.text.replace(/\s+/g, " ").trim(), 400)).filter(Boolean);
  if (!said.length) return null;
  return `Write a title for a chat that began with these messages from the user. At most 6 words, plain words, no quotes, no full stop, no preamble. Answer with the title only. Do not run any tools.\n\n${said.map((s) => `- ${s}`).join("\n")}`;
}

/** Ask for a commit message from the names of the changed files and the size of the change. */
export function commitPrompt(files: { path: string; status?: string }[], additions: number, deletions: number): string | null {
  if (!files.length) return null;
  const list = files.slice(0, 40).map((f) => `- ${clip(f.path, 200)}${f.status ? ` (${f.status})` : ""}`).join("\n");
  return `Write a git commit message for a change to these files (+${additions} -${deletions} lines). First line: an imperative summary of at most 72 characters in the Conventional Commits style (feat:, fix:, docs:, refactor:, test: or chore:). You may add a blank line and one short sentence on why. You cannot see the changes, so keep it modest and do not invent details. Answer with the message only. Do not run any tools.\n\n${list}${files.length > 40 ? `\n- and ${files.length - 40} more` : ""}`;
}

/** The agent's answer as the one thing asked for: fences and quotes off, a title on one line, a commit's subject within 72 characters. */
export function cleanChore(kind: "title" | "commit", raw: string): string | null {
  let t = raw.replace(/^```[a-z]*\n?|\n?```$/gm, "").trim();
  t = t.replace(/^(title|commit message|message)\s*:\s*/i, "").trim();
  if (kind === "title") {
    t = (t.split("\n").find((l) => l.trim()) ?? "").trim().replace(/^["'`]+|["'`]+$/g, "").replace(/[.]+$/, "").trim();
    return t ? clip(t, 80) : null;
  }
  const rows = t.split("\n").map((l) => l.trimEnd());
  while (rows.length && !rows[0]!.trim()) rows.shift();
  if (!rows.length) return null;
  rows[0] = clip(rows[0]!.trim().replace(/^["'`]+|["'`]+$/g, ""), 72);
  return clip(rows.slice(0, 6).join("\n").trim(), 600) || null;
}
