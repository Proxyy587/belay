import SwiftUI

// Small views the workspace panel shares (UI-C). The decisions live in PanelLogic.swift; these draw them.

/// Weekly usage, context, CPU, memory and disk as thin bars under the workspace's rows. Static: nothing animates and nothing samples
/// unless the card is on screen (SystemStats ticks every 2 s only between its appear and disappear, and shares one timer with the notch).
struct MetersCard: View {
    let workspace: String
    @ObservedObject private var core = CoreLink.shared
    @ObservedObject private var stats = SystemStats.shared

    private var windows: [(label: String, percent: Double?)] {
        for e in core.engines where e.status.installed && e.status.auth == "signed-in" {
            if let u = core.insights[e.id]?.usage, u.state == "ok", !u.windows.isEmpty { return u.windows.map { ($0.label, $0.percent) } }
        }
        return []
    }

    private var rows: [PanelMeterRow] {
        let s = stats.snapshot
        var out: [PanelMeterRow] = []
        if let w = PanelMeters.weekly(windows: windows) { out.append(w) }
        if let c = core.contexts[workspace], let r = PanelMeters.context(used: c.used, max: c.max) { out.append(r) }
        out.append(PanelMeters.cpu(s.cpu))
        out.append(PanelMeters.memory(used: s.memUsed, total: s.memTotal))
        out.append(PanelMeters.disk(free: s.diskFree, total: s.diskTotal))
        return out
    }

    var body: some View {
        VStack(spacing: 0) {
            ForEach(rows) { r in meter(r) }
        }
        .padding(.vertical, 4)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .onAppear {
            stats.start(owner: "panel")
            for e in core.engines where e.status.installed && e.status.auth == "signed-in" && core.insights[e.id] == nil { core.loadInsight(e.id) }
        }
        .onDisappear { stats.stop(owner: "panel") }
        .accessibilityElement(children: .contain).accessibilityLabel("Meters")
    }

    private func meter(_ r: PanelMeterRow) -> some View {
        let color: Color = r.tone == "danger" ? Tok.danger : r.tone == "warn" ? Tok.warning : Tok.ink2
        return HStack(spacing: 10) {
            Text(r.label).font(BC.text(12)).foregroundStyle(Tok.ink2).frame(width: 84, alignment: .leading).lineLimit(1)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Tok.ink.opacity(0.1))
                    if let f = r.fill { Capsule().fill(color).frame(width: max(3, g.size.width * f)) }
                }
            }
            .frame(height: 3)
            Text(r.value).font(BC.text(12, .medium)).foregroundStyle(r.tone == "calm" ? Tok.ink : color).lineLimit(1).fixedSize()
                .frame(minWidth: 70, alignment: .trailing)
        }
        .padding(.horizontal, 12).frame(height: 28)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(r.label), \(r.value)")
    }
}

/// A file or folder icon from FileIcon: one small SF Symbol, in a quiet tone.
struct FileIconView: View {
    let name: String
    var dir = false
    var open = false
    var body: some View {
        let s = FileIcon.spec(name: name, dir: dir, open: open)
        Image(systemName: s.symbol).font(.system(size: 11)).foregroundStyle(Self.color(s.tone)).frame(width: 14)
            .accessibilityHidden(true)
    }
    static func color(_ tone: String) -> Color {
        switch tone {
        case "folder": return Tok.ink2
        case "accent": return Tok.live
        case "media": return Tok.warning
        default: return Tok.ink3
        }
    }
}

/// One plain empty state: what the tab does, in two lines, with an optional action.
struct PanelEmpty: View {
    let title: String
    let detail: String
    var action: (title: String, run: () -> Void)?
    var body: some View {
        VStack(spacing: 8) {
            Text(title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink2)
            Text(detail).font(BC.text(12)).foregroundStyle(Tok.ink3).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            if let action {
                Button(action: action.run) {
                    Text(action.title).font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.field)).contentShape(Capsule())
                }.buttonStyle(.plain).bcPointer().padding(.top, 4)
            }
        }
        .padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}
