import type { Notifier, Sh } from "../types";

const q = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** A Notification Center banner through osascript. */
export function osascriptNotifier(run: Sh): Notifier {
  return {
    async notify({ title, body }) {
      const r = await run(["/usr/bin/osascript", "-e", `display notification ${q(body)} with title ${q(title)}`]);
      return r.code === 0;
    },
  };
}
