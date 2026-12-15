import Foundation

/// `belay://` links: open a chat, a buddy, an automation or one of its runs. They only navigate. A link can never send, approve, delete or
/// start anything, so a link from a web page or a message is safe to follow. Ids must look like Belay's own ids, nothing else gets through.
enum DeepLink {
    static let scheme = "belay"
    private static let idChars = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")

    static func validID(_ s: String) -> Bool {
        !s.isEmpty && s.count <= 64 && s.unicodeScalars.allSatisfy { idChars.contains($0) }
    }

    /// `automationOfRun`: which automation a run id belongs to, when the app already knows (it lists runs per automation).
    static func parse(_ url: URL, automationOfRun: (String) -> String? = { _ in nil }) -> NotifyLinkDTO? {
        guard url.scheme?.lowercased() == scheme, let kind = url.host?.lowercased() else { return nil }
        let parts = url.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        guard parts.count == 1, validID(parts[0]) else { return nil }
        let id = parts[0]
        func link(workspace: String? = nil, automation: String? = nil, run: String? = nil) -> NotifyLinkDTO {
            NotifyLinkDTO(workspaceId: workspace, taskId: nil, automationId: automation, runId: run, routineRunId: nil)
        }
        switch kind {
        case "workspace", "chat", "buddy": return link(workspace: id)
        case "automation": return link(automation: id)
        case "run": return link(automation: automationOfRun(id), run: id)
        default: return nil
        }
    }

    static func url(workspace id: String) -> URL? { validID(id) ? URL(string: "\(scheme)://workspace/\(id)") : nil }
}
