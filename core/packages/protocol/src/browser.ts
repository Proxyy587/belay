// The in-app browser pane, driven by an agent (B-094). belayd pushes a `pane.command` to the app, the app runs it in the pane's web view
// and answers with `pane.result`. The pane shows an "agent is driving" banner; Take control hands the mouse and keyboard back to you.
import { z } from "zod";

export const PaneOp = z.enum(["navigate", "click", "type", "read", "screenshot", "back", "forward", "reload"]);
export type PaneOp = z.infer<typeof PaneOp>;

const Thread = z.string().min(1).max(60);

export const PaneRequest = z.discriminatedUnion("type", [
  /** The app's answer to one `pane.command`. `refused: "password"` means the target was a password field and nothing was typed. */
  z.object({
    type: z.literal("pane.result"), id: z.string().max(40), ok: z.boolean(),
    text: z.string().max(60_000).optional(), png: z.string().max(12_000_000).optional(),
    url: z.string().max(2000).optional(), title: z.string().max(300).optional(),
    refused: z.enum(["password", "blocked", "closed"]).optional(), error: z.string().max(400).optional(),
  }),
  /** You took the pane ("user") or handed it back ("agent"). */
  z.object({ type: z.literal("pane.control"), workspaceId: Thread, mode: z.enum(["user", "agent"]) }),
  /** The app asks where a pane stands (on opening a workspace). */
  z.object({ type: z.literal("pane.state"), workspaceId: Thread }),
  /** The preview deployment of the branch's pull request, when `gh` reports one (a chip in the pane). Read only, on demand. */
  z.object({ type: z.literal("browser.preview"), workspaceId: Thread, refresh: z.boolean().optional() }),
]);

export const PaneReply = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("pane.command"), id: z.string().max(40), workspaceId: Thread, op: PaneOp,
    url: z.string().max(2000).optional(), selector: z.string().max(500).optional(), text: z.string().max(5000).optional(),
    x: z.number().optional(), y: z.number().optional(), submit: z.boolean().optional(),
  }),
  z.object({ type: z.literal("browser.preview.result"), workspaceId: z.string(), url: z.string().max(2000).nullable(), label: z.string().max(80).nullable() }),
  /** Who holds the pane: `driving` while an agent acts (and shortly after), `control` is who may act. */
  z.object({ type: z.literal("pane.status"), workspaceId: z.string(), driving: z.boolean(), control: z.enum(["agent", "user"]), action: z.string().max(120).nullable() }),
]);
