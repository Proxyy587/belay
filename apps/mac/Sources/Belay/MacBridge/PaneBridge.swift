import AppKit
import WebKit

// The app's half of the pane bridge (B-094). belayd pushes `pane.command`; this runs it in the workspace's browser pane and answers with
// `pane.result`. Who holds the pane (`pane.status`) is shown as a banner by BrowserPanel. Nothing here polls: a command is one round trip.
// Only http and https pages ever load. What a page returns is handed to belayd, which marks it untrusted before an agent sees it.

struct PaneCommandDTO: Decodable {
    let id: String
    let workspaceId: String
    let op: String
    let url: String?
    let selector: String?
    let text: String?
    let x: Double?
    let y: Double?
    let submit: Bool?
}
struct PaneStatusDTO: Decodable, Equatable {
    let workspaceId: String
    let driving: Bool
    let control: String
    let action: String?
}

extension Notification.Name {
    /// Posted with the workspace id when an agent needs its Browser tab showing.
    static let belayRevealBrowser = Notification.Name("belay.revealBrowser")
}

/// Who holds each workspace's pane, and which web view is its pane. BrowserPanel may register its view with `register`; until it does, the one
/// visible web view in the app's windows is used (the workspace window shows one Browser tab at a time).
@MainActor
final class PaneRegistry: ObservableObject {
    static let shared = PaneRegistry()
    @Published var status: [String: PaneStatusDTO] = [:]
    private struct Weak { weak var web: WKWebView? }
    private var views: [String: Weak] = [:]
    private var captured: Set<ObjectIdentifier> = []
    func register(_ ws: String, _ v: WKWebView?) { views[ws] = Weak(web: v) }

    /// The live web view of a workspace's pane, or nil while its tab is not showing.
    func view(_ ws: String) -> WKWebView? {
        if let v = views[ws]?.web, v.superview != nil { return v }
        let found = NSApp.windows.flatMap { Self.webViews(in: $0.contentView) }.filter { $0.superview != nil && !$0.isHiddenOrHasHiddenAncestor }
        return found.count == 1 ? found[0] : nil
    }
    private static func webViews(in v: NSView?) -> [WKWebView] {
        guard let v else { return [] }
        if let w = v as? WKWebView { return [w] }
        return v.subviews.flatMap { webViews(in: $0) }
    }
    /// Start recording console lines and failed requests in this web view: for every later page load, and the current page now.
    func capture(_ v: WKWebView) async {
        if captured.insert(ObjectIdentifier(v)).inserted {
            v.configuration.userContentController.addUserScript(WKUserScript(source: PaneScripts.capture, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        _ = try? await v.evaluateJavaScript(PaneScripts.capture)
    }
}

@MainActor
final class PaneDriver {
    static let shared = PaneDriver()
    private var running: Set<String> = []

    func run(_ c: PaneCommandDTO) {
        // One command per pane at a time; the agent's tool calls are sequential, so this only guards a runaway caller.
        guard running.insert(c.id).inserted else { return }
        Task { @MainActor in
            let r = await self.execute(c)
            self.running.remove(c.id)
            var d: [String: Any] = ["id": c.id, "ok": r.ok]
            if let v = r.text { d["text"] = String(v.prefix(60_000)) }
            if let v = r.png { d["png"] = v }
            if let v = r.url { d["url"] = String(v.prefix(2000)) }
            if let v = r.title { d["title"] = String(v.prefix(300)) }
            if let v = r.refused { d["refused"] = v }
            if let v = r.error { d["error"] = String(v.prefix(400)) }
            CoreLink.shared.request("pane.result", d)
        }
    }

    struct Outcome { var ok = true; var text: String?; var png: String?; var url: String?; var title: String?; var refused: String?; var error: String? }
    private func fail(_ why: String, refused: String? = nil) -> Outcome { Outcome(ok: false, refused: refused, error: why) }

    private func execute(_ c: PaneCommandDTO) async -> Outcome {
        let state = PaneRegistry.shared
        if c.op == "navigate" {
            guard let u = c.url.flatMap(URL.init(string:)), PaneScripts.allowed(u) else { return fail("Only http and https pages open in the pane.") }
            guard let v = await view(c.workspaceId) else { return fail(Self.noPane) }
            await state.capture(v)
            v.load(URLRequest(url: u))
            await settle(v)
            return Outcome(url: v.url?.absoluteString, title: v.title)
        }
        guard let v = await view(c.workspaceId), v.url != nil else { return fail("No page is open in the pane. Use browser_open first.") }
        await state.capture(v)
        switch c.op {
        case "back", "forward", "reload":
            if c.op == "back" { v.goBack() } else if c.op == "forward" { v.goForward() } else { v.reload() }
            await settle(v)
            return Outcome(url: v.url?.absoluteString, title: v.title)
        case "read": return await script(v, PaneScripts.read)
        case "outline": return await script(v, PaneScripts.outline)
        case "console": return await script(v, PaneScripts.recorded("console"))
        case "network": return await script(v, PaneScripts.recorded("net"))
        case "click":
            let pid = await showPointer(v, PaneScripts.locate(selector: c.selector, text: c.text, x: c.x, y: c.y), verb: "click")
            let out = await script(v, PaneScripts.click(selector: c.selector, text: c.text, x: c.x, y: c.y), settleAfter: true)
            if let pid { AgentPointer.shared.finish(pid, refused: !out.ok) }
            return out
        case "type":
            let pid = await showPointer(v, PaneScripts.locate(selector: c.selector, text: nil, x: nil, y: nil), verb: "type")
            let out = await script(v, PaneScripts.type(selector: c.selector, text: c.text ?? "", submit: c.submit ?? false), settleAfter: c.submit == true)
            if let pid { AgentPointer.shared.finish(pid, refused: !out.ok) }
            return out
        case "screenshot":
            let cfg = WKSnapshotConfiguration()
            cfg.snapshotWidth = 1280
            guard let img = try? await v.takeSnapshot(configuration: cfg), let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) else { return fail("The pane could not take a picture.") }
            return Outcome(png: png.base64EncodedString(), url: v.url?.absoluteString, title: v.title)
        default: return fail("The pane does not know that action.")
        }
    }

    /// Finds where the command is about to act, flies the visible pointer there, and gives it a moment to land before the page is touched (T-43).
    /// Returns the pointer's id to finish with, or nil when the pane is not on screen or the target cannot be found (the command runs anyway).
    private func showPointer(_ v: WKWebView, _ locate: String, verb: String) async -> String? {
        guard let w = v.window, w.isVisible, let r = (try? await v.evaluateJavaScript(locate)) as? [String: Any], r["ok"] as? Bool == true,
              let cx = (r["cx"] as? NSNumber)?.doubleValue, let cy = (r["cy"] as? NSNumber)?.doubleValue else { return nil }
        let inView = PointerLogic.viewPoint(cssX: cx, cssY: cy, zoom: Double(v.pageZoom))
        let screen = w.convertPoint(toScreen: v.convert(NSPoint(x: inView.x, y: inView.y), to: nil))   // `convert` honours the web view's flipped y
        let name = (r["label"] as? String).map { PointerLogic.cleanLabel($0) } ?? ""
        let id = AgentPointer.shared.pointAtAppKit(screen, label: name.isEmpty ? verb : "\(verb) \(name)")
        try? await Task.sleep(for: .milliseconds(ComputerPrefs.reduceMotion ? 80 : 450))
        return id
    }

    private func script(_ v: WKWebView, _ js: String, settleAfter: Bool = false) async -> Outcome {
        guard let r = (try? await v.evaluateJavaScript(js)) as? [String: Any] else { return fail("The page did not answer.") }
        if settleAfter { await settle(v, quiet: 0.35) }
        return Outcome(ok: r["ok"] as? Bool ?? false, text: r["text"] as? String, url: (r["url"] as? String) ?? v.url?.absoluteString, title: (r["title"] as? String) ?? v.title,
                       refused: r["refused"] as? String, error: r["error"] as? String)
    }

    /// Wait for a load to finish (up to 15 s). `quiet` first gives a click time to start one. Runs only during a command.
    private func settle(_ v: WKWebView, quiet: Double = 0.1) async {
        try? await Task.sleep(for: .seconds(quiet))
        var waited = 0.0
        while v.isLoading && waited < 15 { try? await Task.sleep(for: .milliseconds(100)); waited += 0.1 }
    }

    static let noPane = "The pane is not open. Open this workspace's Browser tab in Belay and try again."

    /// The workspace's web view, asking the window to show its Browser tab when it is not showing (up to 4 s).
    private func view(_ ws: String) async -> WKWebView? {
        if let v = PaneRegistry.shared.view(ws) { return v }
        NotificationCenter.default.post(name: .belayRevealBrowser, object: ws)
        for _ in 0..<40 {
            try? await Task.sleep(for: .milliseconds(100))
            if let v = PaneRegistry.shared.view(ws) { return v }
        }
        return nil
    }
}
