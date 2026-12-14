import SwiftUI

// The browser an agent opened for this chat, watched live from the side panel (N-13). Belay's own Chromium-family window does the
// work (one profile folder inside Belay's state, never your everyday one); this shows a picture of it every second and a half while
// the tab is open, and gives you Back, Forward and Reload. Sign in yourself in that window: Belay never types a login.

struct BrowserPane: View {
    @ObservedObject private var core = CoreLink.shared
    let workspace: String
    @State private var address = ""
    @FocusState private var typing: Bool

    private var view: BrowserViewDTO? { core.browserViews[workspace].flatMap { $0.url == nil ? nil : $0 } }

    var body: some View {
        VStack(spacing: 0) {
            bar
            if let v = view, let b64 = v.png, let d = Data(base64Encoded: b64), let img = NSImage(data: d) {
                ScrollView(.vertical) {
                    Image(nsImage: img).resizable().scaledToFit().frame(maxWidth: .infinity)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
                        .padding(12)
                }
            } else {
                VStack(spacing: 6) {
                    Image(systemName: "globe").font(.system(size: 22)).foregroundStyle(Tok.ink3)
                    Text("No page open yet").font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
                    Text("When an agent opens a page for this chat you can watch it here, and move it back, forward or reload it yourself.").font(BC.text(12)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center).padding(.horizontal, 24)
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            if let n = core.browserNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning).padding(.horizontal, 12).padding(.bottom, 8).frame(maxWidth: .infinity, alignment: .leading) }
        }
        .task(id: workspace) {
            // Poll only while this tab is on screen: the task ends when it goes away.
            while !Task.isCancelled {
                core.loadBrowser(workspace)
                try? await Task.sleep(nanoseconds: 1_500_000_000)
            }
        }
        .onChange(of: view?.url) { _, u in if !typing, let u { address = u } }
        .accessibilityElement(children: .contain).accessibilityLabel("Browser")
    }

    private var bar: some View {
        HStack(spacing: 4) {
            BCIconButton(symbol: "chevron.left", label: "Back", size: 24) { core.browserNav(workspace, "back") }
            BCIconButton(symbol: "chevron.right", label: "Forward", size: 24) { core.browserNav(workspace, "forward") }
            BCIconButton(symbol: "arrow.clockwise", label: "Reload", size: 24) { core.browserNav(workspace, "reload") }
            TextField("Address", text: $address).textFieldStyle(.plain).bcTextCursor().font(BC.text(12)).foregroundStyle(Tok.ink)
                .focused($typing).onSubmit { let a = address.trimmingCharacters(in: .whitespaces); if !a.isEmpty { core.browserNav(workspace, "go", url: a) } }
                .padding(.horizontal, 10).frame(height: 26).background(Capsule().fill(BC.field))
            if let u = view?.url, let url = URL(string: u) {
                BCIconButton(symbol: "arrow.up.right.square", label: "Open in your own browser", size: 24) { NSWorkspace.shared.open(url) }
            }
        }
        .padding(.horizontal, 10).frame(height: 36)
    }
}
