import SwiftUI

// Settings, About me: what every buddy knows about you (your name, where you live, how you like things). One shared list in Belay's own
// store, yours to edit. Buddies may suggest additions through their own notes; nothing is saved here unasked. It goes into every buddy's
// prompt as your own data, within a small budget, and never counts as permission.

struct AboutMePage: View {
    private let shared = BuddyEntry(id: "about-me", sprite: BuddyStore.shared.buddies.first?.sprite ?? .beepo, name: "Every Crew buddy", job: "", state: .idle)

    var body: some View {
        SPage(title: "About me", subtitle: "What every Crew buddy should know about you. Kept on this Mac, editable, and never treated as permission to act.") {
            NotesTab(buddy: shared, shared: true)
        }
    }
}
