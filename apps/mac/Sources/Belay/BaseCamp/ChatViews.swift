import SwiftUI
import AppKit
import ImageIO

// The chat's quieter parts (UI-B): a run of tool steps as one row, pictures the agent made as a tidy grid, and the pill that brings
// you back to the end of a long chat. Decisions are in ChatLogic.swift (tested by scripts/chat-selftest.sh). Nothing here loops.

/// Two or more tool steps in a row: "Ran 8 commands", opening to the steps. One press, or Space or Return when focused.
struct ToolGroupRow: View {
    let steps: [ChatStep]
    @State private var open = false
    @State private var hover = false

    var body: some View {
        let pairs = steps.map { (label: $0.label, status: $0.status) }
        let running = steps.contains { $0.status == "running" }
        let failed = steps.contains { $0.status == "failed" }
        VStack(alignment: .leading, spacing: 6) {
            Button { withAnimation(Tok.hover) { open.toggle() } } label: {
                HStack(spacing: 9) {
                    Image(systemName: StepGroupLogic.symbol(pairs)).font(.system(size: 12)).foregroundStyle(failed ? Tok.danger : Tok.ink3).frame(width: 16)
                    Text(StepGroupLogic.summary(pairs)).font(BC.text(13)).foregroundStyle(failed ? Tok.danger : Tok.ink2).lineLimit(1).truncationMode(.tail)
                    if running { Circle().fill(Tok.live).frame(width: 5, height: 5) }
                    Image(systemName: "chevron.right").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3)
                        .rotationEffect(.degrees(open ? 90 : 0)).opacity(hover || open ? 1 : 0.5)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).bcPointer()
            .onHover { h in withAnimation(Tok.hover) { hover = h } }
            .accessibilityLabel(StepGroupLogic.summary(pairs))
            .accessibilityValue(open ? "Expanded" : "Collapsed")
            .accessibilityHint("Shows each step")
            if open {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(steps) { StepRow(label: $0.label, status: $0.status, detail: $0.detail) }
                }
                .padding(.leading, 10).overlay(alignment: .leading) { Rectangle().fill(BC.line).frame(width: 1) }
                .padding(.leading, 7)
                .transition(Tok.reduceMotion ? .opacity : .opacity.combined(with: .offset(y: -4)))
            }
        }
    }
}

/// Pictures the agent produced, from its words and step labels, when the files exist. One alone is large; more sit in a grid.
struct ImageGrid: View {
    let paths: [String]
    @State private var shown: [String] = []

    var body: some View {
        let cols = ImageRefs.columns(shown.count)
        VStack(alignment: .leading, spacing: 0) {
            Color.clear.frame(width: 0, height: 0)   // keeps the task below alive while there is nothing to show yet
            if !shown.isEmpty {
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: cols), alignment: .leading, spacing: 8) {
                    ForEach(shown, id: \.self) { p in
                        Button { NSWorkspace.shared.open(URL(fileURLWithPath: p)) } label: {
                            ChatThumb(path: p, tall: shown.count == 1 ? 260 : 130)
                        }
                        .buttonStyle(.plain).bcPointer()
                        .help((p as NSString).lastPathComponent)
                        .accessibilityLabel("Picture, \((p as NSString).lastPathComponent)").accessibilityHint("Opens it")
                    }
                }
                .frame(maxWidth: shown.count == 1 ? 420 : 560, alignment: .leading)
            }
        }
        .task(id: paths) { shown = paths.filter { FileManager.default.fileExists(atPath: $0) }.prefix(9).map { $0 } }
    }
}

/// A downsampled thumbnail, loaded off the main thread.
private struct ChatThumb: View {
    let path: String
    let tall: CGFloat
    @State private var image: NSImage?
    var body: some View {
        Rectangle().fill(BC.hover)
            .frame(maxWidth: .infinity).frame(height: tall)
            .overlay { if let image { Image(nsImage: image).resizable().scaledToFill() } }
            .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .contentShape(Rectangle())
        .task(id: path) {
            let p = path
            image = await Task.detached(priority: .utility) { () -> NSImage? in
                guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil) else { return nil }
                let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 900]
                guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
                return NSImage(cgImage: cg, size: .zero)
            }.value
        }
    }
}

/// "Jump to latest": appears when you have scrolled away from the end of a chat.
struct JumpToLatest: View {
    var newCount = 0
    let action: () -> Void
    @State private var hover = false
    var body: some View {
        Button(action: action) {
            HStack(spacing: 6) {
                Image(systemName: "arrow.down").font(.system(size: 11, weight: .semibold))
                Text(newCount > 0 ? "\(newCount) new" : "Jump to latest").font(BC.text(12, .medium))
            }
            .foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 30)
            .background(Capsule().fill(hover ? BC.selected : BC.card))
            .overlay(Capsule().strokeBorder(BC.line, lineWidth: 1))
            .shadow(color: .black.opacity(0.18), radius: 8, y: 3)
            .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer().onHover { h in withAnimation(Tok.hover) { hover = h } }
        .accessibilityLabel("Jump to latest message")
    }
}
