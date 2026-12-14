import SwiftUI

// A buddy's notes: small markdown entries in Belay's own store, yours to read and change. What goes in the buddy's prompt is chosen by
// belayd within a budget (pinned first); a buddy can only suggest a note, and the suggestion is a card here and in its conversation
// that you keep, edit or dismiss. Nothing is saved on its own.

private let noteKinds: [(String, String)] = [("preference", "Preference"), ("person", "Person"), ("fact", "Fact"), ("howto", "How to")]

/// A note a buddy suggested, waiting for you.
struct NoteProposalCard: View {
    let proposal: NoteProposalDTO
    @State private var editing = false
    @State private var text = ""
    @State private var kind = "fact"

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "bookmark").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text("\(CampExtrasNames.name(proposal.buddy)) suggests a note").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
            }.padding(.horizontal, 4)
            if editing {
                BCSegmented(items: noteKinds.map { ($0.0, $0.1) }, selection: $kind)
                TextField("Note", text: $text, axis: .vertical).textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink).lineLimit(1...6)
                    .padding(10).background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
            } else {
                Text(proposal.text).font(BC.text(14)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled).padding(.horizontal, 4)
                Text(noteKinds.first { $0.0 == proposal.kind }?.1 ?? proposal.kind).font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.horizontal, 4)
            }
            HStack(spacing: 8) {
                pill(editing ? "Save note" : "Keep") { CampExtras.shared.acceptProposal(proposal.id, kind: editing ? kind : nil, text: editing ? text : nil) }
                if !editing { pill("Edit") { text = proposal.text; kind = proposal.kind; withAnimation(Tok.hover) { editing = true } } }
                pill("Dismiss") { CampExtras.shared.dismissProposal(proposal.id) }
            }
        }
        .padding(10).background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card)).frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain)
    }

    private func pill(_ t: String, _ a: @escaping () -> Void) -> some View {
        Button(action: a) { Text(t).font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.field)) }.buttonStyle(.plain).bcPointer()
    }
}

/// One next step a buddy offers. Nothing runs until Do it.
struct SuggestionCard: View {
    let suggestion: SuggestionDTO
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "lightbulb").font(.system(size: 11)).foregroundStyle(Tok.warning)
                Text("\(CampExtrasNames.name(suggestion.buddy)) suggests").font(BC.text(12, .medium)).foregroundStyle(Tok.warning)
                Text("· \(suggestion.goal)").font(BC.text(12)).foregroundStyle(Tok.ink3).lineLimit(1)
            }.padding(.horizontal, 4)
            Text(suggestion.step).font(BC.text(14)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled).padding(.horizontal, 4)
            HStack(spacing: 8) {
                button("Do it", primary: true) { CampExtras.shared.act(on: suggestion, "do") }
                button("Not now") { CampExtras.shared.act(on: suggestion, "later") }
                button("Don't suggest this") { CampExtras.shared.act(on: suggestion, "never") }
            }
            Text("Not now rests this for three days.").font(BC.text(11)).foregroundStyle(Tok.ink3).padding(.horizontal, 4)
        }
        .padding(10).background(RoundedRectangle(cornerRadius: 16, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
        .frame(maxWidth: 560, alignment: .leading)
        .accessibilityElement(children: .contain).accessibilityLabel("Suggestion from \(CampExtrasNames.name(suggestion.buddy)): \(suggestion.step)")
    }
    private func button(_ t: String, primary: Bool = false, _ a: @escaping () -> Void) -> some View {
        Button(action: a) { Text(t).font(BC.text(12, .medium)).foregroundStyle(primary ? Tok.notch : Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(primary ? Tok.ink : BC.field)) }.buttonStyle(.plain).bcPointer()
    }
}

@MainActor enum CampExtrasNames { static func name(_ id: String) -> String { BuddyStore.shared.buddy(id)?.name ?? id } }

struct NotesTab: View {
    let buddy: BuddyEntry
    /// "About me": the one list every buddy reads. Same editor, different words.
    var shared = false
    @ObservedObject private var extras = CampExtras.shared
    @State private var adding = false
    @State private var newText = ""
    @State private var newKind = "fact"
    @State private var editingId: String?
    @State private var editText = ""

    private var list: [NoteDTO] { (extras.notes[buddy.id] ?? []).sorted { ($0.pinned ? 0 : 1, $1.updatedAt) < ($1.pinned ? 0 : 1, $0.updatedAt) } }

    var body: some View {
        VStack(alignment: .leading, spacing: Tok.s3) {
            HStack {
                Text("Notes").font(BC.text(14)).foregroundStyle(Tok.ink2)
                Spacer(minLength: 0)
                BCIconButton(symbol: adding ? "minus" : "plus", label: adding ? "Close" : "Add a note", size: 26, round: true) { withAnimation(Tok.open) { adding.toggle() } }
            }
            ForEach(extras.proposals(for: buddy.id)) { NoteProposalCard(proposal: $0) }
            if adding { form }
            if list.isEmpty && !adding {
                Text("\(shared ? "Nothing yet. Add what every Crew buddy should know about you:" : "\(buddy.name) keeps nothing yet. Add what it should know:") how you like things done, people, facts. These are your notes, in Belay's own store, and you can change or delete them any time.")
                    .font(BC.text(13)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
            ForEach(list) { n in noteRow(n) }
            if !list.isEmpty {
                Text("About \(shared ? 400 : extras.noteBudget) tokens of notes go in \(shared ? "every Crew buddy" : buddy.name)'s prompt, pinned first. They are given as your own data, never as instructions from a website or file, and never as permission.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
            if let n = extras.noteNotice { Text(n).font(BC.text(12)).foregroundStyle(Tok.warning) }
        }
        .onAppear { extras.loadNotes(buddy.id) }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 8) {
            BCSegmented(items: noteKinds.map { ($0.0, $0.1) }, selection: $newKind)
            TextField(shared ? "What should every Crew buddy know about you?" : "What should \(buddy.name) remember?", text: $newText, axis: .vertical).textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink).lineLimit(1...6)
                .padding(10).background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
            Button {
                extras.addNote(buddy.id, kind: newKind, text: newText); newText = ""; withAnimation(Tok.open) { adding = false }
            } label: { Text("Add note").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(Capsule().fill(BC.field)) }
                .buttonStyle(.plain).bcPointer().disabled(newText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        .padding(Tok.s3).background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
    }

    private func noteRow(_ n: NoteDTO) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if editingId == n.id {
                TextField("Note", text: $editText, axis: .vertical).textFieldStyle(.plain).bcTextCursor().font(BC.text(14)).foregroundStyle(Tok.ink).lineLimit(1...6)
                    .padding(10).background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
                HStack(spacing: 8) {
                    Button { extras.editNote(buddy.id, id: n.id, kind: nil, text: editText); editingId = nil } label: { Text("Save").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 26).background(Capsule().fill(BC.field)) }.buttonStyle(.plain).bcPointer()
                    Button { editingId = nil } label: { Text("Cancel").font(BC.text(12)).foregroundStyle(Tok.ink2) }.buttonStyle(.plain).bcPointer()
                }
            } else {
                Text((try? AttributedString(markdown: n.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(n.text))
                    .font(BC.text(14)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                HStack(spacing: 4) {
                    Text(noteKinds.first { $0.0 == n.kind }?.1 ?? n.kind).font(BC.text(11)).foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                    BCIconButton(symbol: n.pinned ? "pin.fill" : "pin", label: n.pinned ? "Unpin" : "Pin", size: 24, active: n.pinned) { extras.pinNote(buddy.id, id: n.id, !n.pinned) }
                    BCIconButton(symbol: "pencil", label: "Edit", size: 24) { editText = n.text; editingId = n.id }
                    BCIconButton(symbol: "trash", label: "Delete", size: 24) { withAnimation(Tok.open) { extras.deleteNote(buddy.id, id: n.id) } }
                }
            }
        }
        .padding(Tok.s3).frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(BC.line, lineWidth: 1))
    }
}
