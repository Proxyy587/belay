import SwiftUI
import WebKit

// The Browser tab: your dev server, inside the workspace. Dev ports come from belayd (`ports.list`: listeners whose process
// runs inside this workspace's folder, plus the ports the repo's .belay/config.toml lists). Ports are read when the tab opens
// and on Refresh, never polled. The web view is made when the tab shows and dropped when it goes (see docs/spikes/browser.md).

@MainActor
final class BrowserState: ObservableObject {
    static let shared = BrowserState()
    /// The address last shown per workspace, kept so the tab comes back where it was.
    @Published var addresses: [String: String] = [:]
}

struct BrowserPanel: View {
    let workspace: WorkspaceEntry
    @ObservedObject private var files = FilesStore.shared
    @ObservedObject private var state = BrowserState.shared
    @StateObject private var nav = WebNav()
    @State private var field = ""

    private var ws: String { workspace.id }
    private var ports: [DevPortDTO] { files.ports[ws] ?? [] }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 4) {
                BCIconButton(symbol: "chevron.left", label: "Back", size: 24) { nav.view?.goBack() }
                BCIconButton(symbol: "chevron.right", label: "Forward", size: 24) { nav.view?.goForward() }
                BCIconButton(symbol: "arrow.clockwise", label: "Reload", size: 24) { nav.view?.reload() }
                TextField("localhost:3000", text: $field)
                    .textFieldStyle(.plain).font(BC.mono(12)).foregroundStyle(Tok.ink)
                    .padding(.horizontal, 10).frame(height: 28)
                    .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.field))
                    .onSubmit { go(field) }
                    .accessibilityLabel("Address")
                BCIconButton(symbol: "arrow.up.forward.square", label: "Open in your browser", size: 24) {
                    if let u = URL(string: normalized(field)) { NSWorkspace.shared.open(u) }
                }
            }
            .padding(.horizontal, 10).padding(.bottom, 8)
            if !ports.isEmpty { portRow }
            if let a = state.addresses[ws], !a.isEmpty {
                WebHost(address: a, nav: nav) { field = $0; state.addresses[ws] = $0 }
                    .clipShape(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous))
                    .padding(.horizontal, 8).padding(.bottom, 8)
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text(ports.isEmpty ? "No dev server running" : "Pick a port").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                    Text(ports.isEmpty ? "Start one in this workspace's terminal and it shows up here, or type an address above."
                                       : "These are listening from this workspace.")
                        .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                    if ports.isEmpty {
                        Button { files.loadPorts(ws) } label: { Text("Look again").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)) }
                            .buttonStyle(.bcPill).padding(.top, 4)
                    }
                }
                .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                Spacer(minLength: 0)
            }
        }
        .onAppear { field = state.addresses[ws] ?? ""; files.loadPorts(ws) }
        .accessibilityElement(children: .contain).accessibilityLabel("Browser")
    }

    private var portRow: some View {
        HStack(spacing: 6) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(ports) { p in
                        Button { go("localhost:\(p.port)") } label: {
                            HStack(spacing: 5) {
                                Circle().fill(Tok.live).frame(width: 6, height: 6)
                                Text(":\(p.port)").font(BC.mono(12)).foregroundStyle(Tok.ink)
                                Text(p.command).font(BC.text(11)).foregroundStyle(Tok.ink3)
                            }
                            .padding(.horizontal, 9).frame(height: 24).background(Capsule().fill(BC.selected))
                        }
                        .buttonStyle(.plain).accessibilityLabel("Open port \(p.port), \(p.command)")
                    }
                }
            }
            Spacer(minLength: 0)
            BCIconButton(symbol: "arrow.triangle.2.circlepath", label: "Look for dev servers", size: 24) { files.loadPorts(ws) }
        }
        .padding(.horizontal, 10).padding(.bottom, 8)
    }

    private func normalized(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespaces)
        if t.isEmpty { return "" }
        return t.contains("://") ? t : "http://\(t)"
    }

    private func go(_ s: String) {
        let n = normalized(s)
        guard let u = URL(string: n), let scheme = u.scheme, ["http", "https"].contains(scheme) else { return }
        field = n
        if state.addresses[ws] == n { nav.view?.load(URLRequest(url: u)) } else { state.addresses[ws] = n }
    }
}

@MainActor
final class WebNav: ObservableObject { weak var view: WKWebView? }

/// WKWebView over a persistent default store (so a dev login survives). Only http and https load.
private struct WebHost: NSViewRepresentable {
    let address: String
    let nav: WebNav
    var onNavigate: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onNavigate) }

    func makeNSView(context: Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        let v = WKWebView(frame: .zero, configuration: cfg)
        v.navigationDelegate = context.coordinator
        v.setValue(false, forKey: "drawsBackground")
        v.setAccessibilityLabel("Web page")
        nav.view = v
        context.coordinator.loaded = address
        if let u = URL(string: address) { v.load(URLRequest(url: u)) }
        return v
    }

    func updateNSView(_ v: WKWebView, context: Context) {
        context.coordinator.onNavigate = onNavigate
        if context.coordinator.loaded != address, let u = URL(string: address) {
            context.coordinator.loaded = address
            v.load(URLRequest(url: u))
        }
    }

    static func dismantleNSView(_ v: WKWebView, coordinator: Coordinator) { v.stopLoading(); v.navigationDelegate = nil }

    final class Coordinator: NSObject, WKNavigationDelegate {
        var onNavigate: (String) -> Void
        var loaded = ""
        init(_ f: @escaping (String) -> Void) { onNavigate = f }
        func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @MainActor @Sendable @escaping (WKNavigationActionPolicy) -> Void) {
            let s = a.request.url?.scheme ?? ""
            decisionHandler(["http", "https", "about"].contains(s) ? .allow : .cancel)
        }
        func webView(_ w: WKWebView, didCommit n: WKNavigation!) {
            if let u = w.url?.absoluteString { loaded = u; onNavigate(u) }
        }
    }
}
