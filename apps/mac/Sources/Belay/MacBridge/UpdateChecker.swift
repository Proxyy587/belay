import SwiftUI

// "A newer Belay is out": once a day (and at launch) Belay asks GitHub's public releases page for the newest version and, when it is newer
// than this one, shows a small card with Download and Later. It sends nothing about you (no account, no id; a plain GET) and installs nothing
// by itself: Download opens the release page. Switch it off in Settings → About. Installing in place needs Sparkle and the owner's signing
// key (docs/features-final.md H5); until then this is the honest version of "update ready".

enum UpdateLogic {
    /// "v0.2.1" and "0.2" as numbers, so 0.10 is newer than 0.9.
    static func parts(_ v: String) -> [Int] {
        var s = v.trimmingCharacters(in: .whitespaces)
        if s.hasPrefix("v") || s.hasPrefix("V") { s.removeFirst() }
        let core = s.split(whereSeparator: { $0 == "-" || $0 == "+" }).first.map(String.init) ?? s
        return core.split(separator: ".").map { Int($0.filter(\.isNumber)) ?? 0 }
    }
    /// Is `latest` newer than `current`? A missing part counts as 0, so 1.0 equals 1.0.0.
    static func isNewer(_ latest: String, than current: String) -> Bool {
        let a = parts(latest), b = parts(current)
        for i in 0..<max(a.count, b.count) {
            let x = i < a.count ? a[i] : 0, y = i < b.count ? b[i] : 0
            if x != y { return x > y }
        }
        return false
    }
}

@MainActor
final class UpdateChecker: ObservableObject {
    static let shared = UpdateChecker()
    struct Found: Equatable { let version: String; let page: URL }
    @Published private(set) var found: Found?
    private var timer: Timer?
    /// Where releases are published. One place to change if the repository moves.
    private static let feed = URL(string: "https://api.github.com/repos/Proxyy587/belay/releases/latest")!

    var current: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0" }
    private var skipped: String { get { UserDefaults.standard.string(forKey: "update.skipped") ?? "" } set { UserDefaults.standard.set(newValue, forKey: "update.skipped") } }

    func start() {
        guard AppSettings.shared.checkForUpdates, timer == nil else { return }
        check()
        timer = Timer.scheduledTimer(withTimeInterval: 24 * 3600, repeats: true) { _ in MainActor.assumeIsolated { UpdateChecker.shared.check() } }
    }

    func check() {
        guard AppSettings.shared.checkForUpdates else { found = nil; return }
        var req = URLRequest(url: Self.feed, timeoutInterval: 15)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.setValue("Belay", forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { data, _, _ in
            guard let data, let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let tag = j["tag_name"] as? String, j["draft"] as? Bool != true, j["prerelease"] as? Bool != true,
                  let html = (j["html_url"] as? String).flatMap(URL.init(string:)), html.host == "github.com" else { return }
            DispatchQueue.main.async { MainActor.assumeIsolated {
                let me = UpdateChecker.shared
                me.found = UpdateLogic.isNewer(tag, than: me.current) && tag != me.skipped ? Found(version: tag, page: html) : nil
            } }
        }.resume()
    }

    func later() { if let f = found { skipped = f.version }; found = nil }
    func download() { if let f = found { NSWorkspace.shared.open(f.page) } }
}

/// The card above Connect apps: what is out, Download, Later.
struct UpdateCard: View {
    @ObservedObject private var updates = UpdateChecker.shared
    var body: some View {
        if let f = updates.found {
            VStack(alignment: .leading, spacing: 10) {
                Text("Belay \(f.version.hasPrefix("v") ? String(f.version.dropFirst()) : f.version) is out").font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
                Text("You have \(updates.current). Download opens the release page.").font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Button { updates.download() } label: { Text("Download").font(BC.text(12, .medium)).foregroundStyle(BC.frame).padding(.horizontal, 14).frame(height: 28).background(Capsule().fill(Tok.ink)) }
                        .buttonStyle(.plain).accessibilityLabel("Download the new version")
                    Button { withAnimation(Tok.hover) { updates.later() } } label: { Text("Later").font(BC.text(12)).foregroundStyle(Tok.ink2).padding(.horizontal, 10).frame(height: 28) }
                        .buttonStyle(.plain)
                }
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
            .transition(.opacity)
        }
    }
}
