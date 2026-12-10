import AppKit
import WebKit

// Draws Mermaid text as an SVG string, offline. One hidden web view holds the bundled library; it is created on the first diagram and
// let go a minute after the last one, so a chat without diagrams costs nothing. The safety rules are in MermaidLogic.swift: the page
// allows no requests, every navigation is refused, the diagram goes in as data, and the answer is checked before anything shows it.
// Depends on AppKit and WebKit only, so a command-line check can compile it with MermaidLogic.swift.

@MainActor
final class MermaidRenderer: NSObject, WKNavigationDelegate {
    static let shared = MermaidRenderer()

    enum Failure: Error, Equatable {
        case libraryMissing
        case unsafe
        case timedOut
        case failed(String)
    }

    /// Where the library is. The app sets nothing: `locate()` finds it in the bundle (or next to a development checkout).
    var libraryURL: URL? = MermaidRenderer.locate()
    var timeout: TimeInterval = 15
    var idleSeconds: UInt64 = 60

    private var web: WKWebView?
    private var loading: Task<Void, Error>?
    private var tail: Task<Void, Never>?
    private var cache: [String: String] = [:]
    private var order: [String] = []
    private var idle: Task<Void, Never>?
    private var pageLoaded: CheckedContinuation<Void, Error>?

    static func locate() -> URL? {
        let fm = FileManager.default
        var candidates: [URL] = []
        if let r = Bundle.main.resourceURL { candidates.append(r.appendingPathComponent("mermaid/mermaid.min.js")) }
        // A development build remembers where core/ is; the library sits beside the app sources.
        if let core = Bundle.main.object(forInfoDictionaryKey: "BelayCoreDir") as? String {
            candidates.append(URL(fileURLWithPath: core).deletingLastPathComponent().appendingPathComponent("apps/mac/Resources/mermaid/mermaid.min.js"))
        }
        return candidates.first { fm.fileExists(atPath: $0.path) }
    }

    var available: Bool { libraryURL != nil }

    /// The SVG for `source`, from the cache when it was drawn before. Draws one at a time.
    func render(_ source: String, dark: Bool) async throws -> String {
        let key = (dark ? "d:" : "l:") + source
        if let hit = cache[key] { return hit }
        guard libraryURL != nil else { throw Failure.libraryMissing }
        idle?.cancel()
        let previous = tail
        let work = Task<String, Error> { [self] in
            _ = await previous?.value
            return try await draw(source, dark: dark)
        }
        tail = Task { _ = await work.result }
        defer { scheduleRelease() }
        let svg = try await work.value
        guard MermaidLogic.isSafeSVG(svg) else { throw Failure.unsafe }
        cache[key] = svg
        order.append(key)
        if order.count > 40 { cache[order.removeFirst()] = nil }
        return svg
    }

    private func draw(_ source: String, dark: Bool) async throws -> String {
        try await ensureReady()
        guard let web else { throw Failure.failed("The drawing page went away.") }
        return try await withThrowingTaskGroup(of: String.self) { group in
            group.addTask { @MainActor in
                do {
                    let r = try await web.callAsyncJavaScript("return await belayRender(source, dark);", arguments: ["source": source, "dark": dark], in: nil, contentWorld: .page)
                    guard let svg = r as? String else { throw Failure.failed("No drawing came back.") }
                    return svg
                } catch let e as Failure { throw e }
                catch { throw Failure.failed(Self.message(error)) }
            }
            group.addTask { [timeout] in
                try await Task.sleep(nanoseconds: UInt64(timeout * 1_000_000_000))
                throw Failure.timedOut
            }
            defer { group.cancelAll() }
            do { return try await group.next()! } catch Failure.timedOut { self.teardown(); throw Failure.timedOut }
        }
    }

    private static func message(_ error: Error) -> String {
        let ns = error as NSError
        if let m = ns.userInfo["WKJavaScriptExceptionMessage"] as? String { return m }
        return ns.localizedDescription
    }

    private func ensureReady() async throws {
        if web != nil, let loading { return try await loading.value }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = true   // only our own library runs here
        let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1000, height: 800), configuration: config)
        view.navigationDelegate = self
        web = view
        let task = Task<Void, Error> { [self] in
            guard let url = libraryURL, let lib = try? String(contentsOf: url, encoding: .utf8) else { throw Failure.libraryMissing }
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                pageLoaded = c
                view.loadHTMLString(MermaidLogic.pageHTML, baseURL: nil)
            }
            _ = try await view.evaluateJavaScript(lib)
            _ = try await view.evaluateJavaScript(MermaidLogic.bootstrap)
        }
        loading = task
        do { try await task.value } catch { teardown(); throw error }
    }

    private func scheduleRelease() {
        idle?.cancel()
        idle = Task { [idleSeconds] in
            try? await Task.sleep(nanoseconds: idleSeconds * 1_000_000_000)
            if !Task.isCancelled { self.teardown() }
        }
    }

    private func teardown() {
        web?.navigationDelegate = nil
        web?.stopLoading()
        web = nil
        loading = nil
        pageLoaded?.resume(throwing: Failure.failed("The drawing page was closed."))
        pageLoaded = nil
    }

    // MARK: WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pageLoaded?.resume(); pageLoaded = nil
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        pageLoaded?.resume(throwing: error); pageLoaded = nil
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        pageLoaded?.resume(throwing: error); pageLoaded = nil
    }

    /// The page is loaded from a string once; after that nothing may navigate anywhere.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = navigationAction.request.url?.absoluteString ?? ""
        decisionHandler(pageLoaded != nil && (url == "about:blank" || url.isEmpty) ? .allow : .cancel)
    }
}
