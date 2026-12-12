import type { Notifier, Sh } from "../types";

/** A desktop notification through `notify-send` (libnotify). False when it is not installed. */
export function notifySendNotifier(run: Sh): Notifier {
  return { async notify({ title, body }) { return (await run(["notify-send", "--app-name=Belay", "--", title, body])).code === 0; } };
}
