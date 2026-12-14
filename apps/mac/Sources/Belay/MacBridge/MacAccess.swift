import AppKit
import ApplicationServices
import CoreGraphics
import SwiftUI

// What an agent needs to use your Mac, and your way to stop it. Reading the permissions never shows a prompt; the buttons that ask
// macOS (or open System Settings) are pressed by you. While any agent holds a Mac lease, Esc takes the Mac back from anywhere
// (the global key needs Accessibility, which the lease needs anyway), and a banner says so in every Base camp window.

@MainActor
final class MacAccess: ObservableObject {
    static let shared = MacAccess()
    @Published private(set) var accessibility = AXIsProcessTrusted()
    @Published private(set) var screen = CGPreflightScreenCaptureAccess()
    private var monitors: [Any] = []

    func refresh() { accessibility = AXIsProcessTrusted(); screen = CGPreflightScreenCaptureAccess() }

    /// Shows macOS's own prompt (you pressed the button).
    func askAccessibility() {
        _ = AXIsProcessTrustedWithOptions(["AXTrustedCheckOptionPrompt": true] as CFDictionary)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.refresh() }
    }
    func askScreen() { _ = CGRequestScreenCaptureAccess(); DispatchQueue.main.asyncAfter(deadline: .now() + 1) { self.refresh() } }

    func openSettings(_ pane: String) {
        if let u = URL(string: "x-apple.systempreferences:com.apple.preference.security?\(pane)") { NSWorkspace.shared.open(u) }
    }

    /// Esc ends every lease while one is held. Installed when a lease starts, removed when none is left.
    func watchEscape(active: Bool) {
        if active, monitors.isEmpty {
            let take: (NSEvent) -> Void = { e in if e.keyCode == 53 { Task { @MainActor in CoreLink.shared.takeBackMac(nil) } } }
            if let g = NSEvent.addGlobalMonitorForEvents(matching: .keyDown, handler: take) { monitors.append(g) }
            if let l = NSEvent.addLocalMonitorForEvents(matching: .keyDown, handler: { e in take(e); return e }) { monitors.append(l) }
        } else if !active {
            monitors.forEach { NSEvent.removeMonitor($0) }
            monitors = []
        }
    }
}

/// Shown across the top of Base camp while an agent holds a Mac lease.
struct LeaseBanner: View {
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var access = MacAccess.shared
    var body: some View {
        Group {
            if !core.macLeases.isEmpty {
                HStack(spacing: 10) {
                    Image(systemName: "cursorarrow.rays").foregroundStyle(Tok.warning)
                    Text("An agent is using your Mac.").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                    Text(access.accessibility ? "Press Esc to take it back." : "Press Take back to end it.").font(BC.text(12)).foregroundStyle(Tok.ink2)
                    Button { core.takeBackMac(nil) } label: {
                        Text("Take back").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 10).frame(height: 24)
                            .background(RoundedRectangle(cornerRadius: 7, style: .continuous).fill(BC.field))
                    }.buttonStyle(.plain).bcPointer()
                }
                .padding(.horizontal, 14).frame(height: 36)
                .background(Capsule().fill(BC.card))
                .overlay(Capsule().strokeBorder(Tok.warning.opacity(0.6), lineWidth: 1))
                .padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .onChange(of: core.macLeases.isEmpty) { _, empty in access.watchEscape(active: !empty) }
    }
}
