import SwiftUI
import AppKit

/// Under a failed turn: the one next step (a detail line, the exact command, and a Copy button). No animation.
struct ErrorNoticeRow: View {
    let notice: ChatErrorNotice
    @State private var copied = false

    var body: some View {
        if notice.detail != nil || notice.command != nil {
            VStack(alignment: .leading, spacing: 6) {
                if let d = notice.detail { Text(d).font(BC.text(13)).foregroundStyle(Tok.ink2) }
                if let c = notice.command {
                    HStack(spacing: 8) {
                        Text(c).font(.system(size: 12, design: .monospaced)).foregroundStyle(Tok.ink).textSelection(.enabled)
                        if let label = notice.actionLabel {
                            Button { NSPasteboard.general.clearContents(); NSPasteboard.general.setString(c, forType: .string); copied = true } label: {
                                Text(copied ? "Copied" : label).font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                                    .padding(.horizontal, 10).frame(height: 24).background(Capsule().fill(BC.hover))
                            }.buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 10).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(Tok.ink.opacity(0.06)))
                }
            }
            .padding(.leading, 6)
        }
    }
}
