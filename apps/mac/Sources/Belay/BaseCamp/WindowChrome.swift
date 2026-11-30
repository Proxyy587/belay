import AppKit
import SwiftUI

/// A strip that drags the window (the title bar). Only this moves the window, so dragging anywhere else, such as a resize handle,
/// never carries the window along. A double-click zooms it, as on any Mac title bar.
struct WindowDragArea: NSViewRepresentable {
    func makeNSView(context: Context) -> NSView { DragView() }
    func updateNSView(_ view: NSView, context: Context) {}

    private final class DragView: NSView {
        override var mouseDownCanMoveWindow: Bool { true }
        override func mouseDown(with event: NSEvent) {
            if event.clickCount == 2 { window?.performZoom(nil) } else { super.mouseDown(with: event) }
        }
    }
}

/// A divider you drag to resize the panel beside it, between a minimum and a maximum; a double-click puts it back.
/// `panelOnRight`: the panel is on the handle's right, so dragging left makes it wider.
struct BCResizeHandle: View {
    @Binding var width: Double
    let range: ClosedRange<Double>
    var panelOnRight = false
    let reset: Double
    @State private var startWidth: Double?
    @State private var hover = false
    @State private var pushed = false

    private var active: Bool { hover || startWidth != nil }

    var body: some View {
        ZStack {
            Rectangle().fill(Color.clear)
            Rectangle().fill(active ? Tok.accent.opacity(0.65) : (panelOnRight ? BC.line : .clear)).frame(width: active ? 2 : 1)
        }
        .frame(width: 8)
        .contentShape(Rectangle())
        .onHover { inside in
            hover = inside
            if inside, !pushed { NSCursor.resizeLeftRight.push(); pushed = true }
            else if !inside, pushed, startWidth == nil { NSCursor.pop(); pushed = false }
        }
        .onDisappear { if pushed { NSCursor.pop(); pushed = false } }
        .gesture(DragGesture(minimumDistance: 2, coordinateSpace: .global)
            .onChanged { d in
                if startWidth == nil { startWidth = width }
                let delta = Double(panelOnRight ? -d.translation.width : d.translation.width)
                width = clamped((startWidth ?? width) + delta)
            }
            .onEnded { _ in
                startWidth = nil
                if !hover, pushed { NSCursor.pop(); pushed = false }
            })
        .simultaneousGesture(TapGesture(count: 2).onEnded { width = clamped(reset) })
        .accessibilityLabel("Resize panel")
        .accessibilityValue("\(Int(width)) points")
        .accessibilityAdjustableAction { dir in width = clamped(width + (dir == .increment ? 16 : -16)) }
        .help("Drag to resize. Double-click to reset.")
    }

    private func clamped(_ v: Double) -> Double { min(range.upperBound, max(range.lowerBound, v)) }
}
