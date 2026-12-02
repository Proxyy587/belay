// Protocol v1, tools subset: how Belay's own MCP server (started by the agent) reaches belayd. It is told which thread it serves
// and can only act for that thread. Additive within v1.
import { z } from "zod";

export const ToolRequest = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tool.call"), thread: z.string().max(60), name: z.enum(["remember", "handoff"]), args: z.record(z.unknown()) }),
]);
export const ToolReply = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tool.result"), ok: z.boolean(), text: z.string().max(2000) }),
]);
