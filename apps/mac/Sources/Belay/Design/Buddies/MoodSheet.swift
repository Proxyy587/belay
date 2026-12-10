import SwiftUI
import AppKit

#if DEBUG
/// `--moods`: every face, labelled, in one window, so the twelve moods can be checked by eye (and by screenshot).
@MainActor enum MoodSheet {
    private static var window: NSWindow?
    static let faces: [(String, BuddyMood)] = [("Thinking", .thinking), ("Searching", .searching), ("Working", .working), ("Listening", .listening),
                                               ("Happy", .happy), ("Excited", .excited), ("Love", .love), ("Surprised", .surprised),
                                               ("Confused", .confused), ("Annoyed", .annoyed), ("Sad", .sad), ("Asleep", .sleep)]
    static func showIfRequested() {
        guard CommandLine.arguments.contains("--moods") else { return }
        let view = LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 4), spacing: 28) {
            ForEach(faces, id: \.0) { f in
                VStack(spacing: 10) { BuddyView(id: .beepo, mood: f.1, size: 96); Text(f.0).font(.system(size: 15, weight: .medium)).foregroundStyle(.white) }
            }
        }.padding(40).frame(width: 760, height: 560).background(Color.black)
        let w = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 560), styleMask: [.titled, .closable], backing: .buffered, defer: false)
        w.title = "Moods"; w.isReleasedWhenClosed = false
        w.contentView = NSHostingView(rootView: view)
        w.center(); w.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        window = w
    }
}
#endif
