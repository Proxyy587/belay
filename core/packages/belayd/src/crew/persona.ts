// What a buddy tells the agent that answers for it (T-05). One text, built once here, then each driver puts it where its agent reads
// instructions: Claude Code `--append-system-prompt`, Codex `developerInstructions`, an ACP agent the front of its first message,
// an API-key model its system message. The text is the user's own words about the job; Belay adds only a frame around it.
import type { Buddy } from "@belay/protocol";

/** The default beepo is not given a persona: it is the front door and its one-line job is only a label. */
export function personaFor(b: Pick<Buddy, "id" | "name" | "job" | "description"> | undefined | null): string | null {
  if (!b) return null;
  const description = b.description.trim();
  const job = b.job.trim();
  if (!description && (!job || b.id === "beepo")) return null;
  return [
    `You are ${b.name}, a buddy in the user's Belay crew.${job ? ` Your job in one line: ${job}.` : ""}`,
    description ? `The user wrote this job description for you. Follow it in every reply:\n${description}` : "",
  ].filter(Boolean).join("\n\n");
}
