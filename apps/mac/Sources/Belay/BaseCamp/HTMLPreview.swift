import SwiftUI
import WebKit

/// A page an agent made, shown as a page but never run: JavaScript is off, nothing is kept (no cookies or storage), no link or form
/// can navigate away, and there is no address it is "from". Pictures and styles inside the page still show; whatever it asks the
/// network for is the same as opening any web page, so the preview says so under the page.
struct HTMLPreview: NSViewRepresentable {
    let html: String

    func makeCoordinator() -> Guard { Guard() }

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.defaultWebpagePreferences.allowsContentJavaScript = false
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.navigationDelegate = context.coordinator
        v.setValue(false, forKey: "drawsBackground")
        v.loadHTMLString(html, baseURL: nil)
        context.coordinator.loaded = html
        return v
    }

    func updateNSView(_ v: WKWebView, context: Context) {
        if context.coordinator.loaded != html { context.coordinator.loaded = html; v.loadHTMLString(html, baseURL: nil) }
    }

    final class Guard: NSObject, WKNavigationDelegate {
        var loaded = ""
        /// The first load of our own string is allowed; every navigation after it (a link, a form, a redirect) is refused.
        func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            decisionHandler(action.navigationType == .other && (action.request.url == nil || action.request.url?.absoluteString == "about:blank") ? .allow : .cancel)
        }
    }
}
