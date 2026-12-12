import type { Notifier, Sh } from "../types";

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const ps = (s: string) => s.replace(/'/g, "''");

/** A toast through PowerShell and the built-in WinRT toast API (no module). UNVERIFIED on a real Windows machine. */
export function toastNotifier(run: Sh): Notifier {
  return {
    async notify({ title, body }) {
      const toast = `<toast><visual><binding template="ToastGeneric"><text>${xml(title)}</text><text>${xml(body)}</text></binding></visual></toast>`;
      const script = [
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null",
        "[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null",
        "$x = New-Object Windows.Data.Xml.Dom.XmlDocument",
        `$x.LoadXml('${ps(toast)}')`,
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('Belay').Show([Windows.UI.Notifications.ToastNotification]::new($x))",
      ].join("; ");
      return (await run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script])).code === 0;
    },
  };
}
