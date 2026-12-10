// Bringing memories in from somewhere else: the text another assistant's memory export gave you, or a CLAUDE.md / AGENTS.md. The text
// is DATA: nothing in it is run or obeyed, and nothing becomes a note until you accept it (each line is a suggestion card).
import type { Notes } from "./notes";

const KINDS: [RegExp, "preference" | "person" | "fact" | "howto"][] = [
  [/\b(prefers?|likes?|dislikes?|loves?|hates?|always|never|favou?rite|wants?|avoid|don'?t like)\b/i, "preference"],
  [/\b(how to|steps?|to do this|run `|use `|workflow|process for)\b/i, "howto"],
  [/\b(wife|husband|partner|friend|colleague|manager|boss|sister|brother|mother|father|son|daughter|named|lives with|works with)\b/i, "person"],
];

/** Pieces worth keeping: bullets and short paragraphs; headings, fences, rules, URLs-only lines and prompt-like orders are dropped. */
export function pieces(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of text.replace(/\r/g, "").split("\n")) {
    const l = raw.trim();
    if (l.startsWith("```")) { fenced = !fenced; continue; }
    if (fenced || !l || /^#{1,6}\s/.test(l) || /^[-=*_]{3,}$/.test(l) || /^<[^>]+>$/.test(l)) continue;
    const t = l.replace(/^([-*•]|\d+[.)])\s+/, "").replace(/^\[[^\]]*\]\s*/, "").replace(/\*\*/g, "").replace(/^`+|`+$/g, "").trim();
    if (t.length < 8 || /^https?:\/\/\S+$/.test(t)) continue;
    // A memory export often prefixes a date: "2024-05-01: User likes ...".
    out.push(t.replace(/^\d{4}-\d{2}-\d{2}[:\s-]+/, "").slice(0, 600));
  }
  return [...new Set(out)];
}

export function guessKind(t: string): "preference" | "person" | "fact" | "howto" {
  for (const [re, k] of KINDS) if (re.test(t)) return k;
  return "fact";
}

export function importNotes(notes: Notes, buddy: string, text: string, max = 20): { proposals: import("@belay/protocol").NoteProposal[]; skipped: number } {
  const have = new Set(notes.list(buddy).map((n) => n.text.toLowerCase()));
  const proposals: import("@belay/protocol").NoteProposal[] = [];
  let skipped = 0;
  for (const p of pieces(text)) {
    if (have.has(p.toLowerCase())) { skipped++; continue; }
    if (proposals.length >= max) { skipped++; continue; }
    const r = notes.propose(buddy, guessKind(p), p);
    if (!r.ok) { skipped++; continue; }
    proposals.push(r.value);
  }
  return { proposals, skipped };
}
