import SwiftUI

// Rewind (B-070): put a Crew buddy's files back as they were before one of your messages, and optionally resend that message edited.
// belayd saved the files, builds the preview and writes nothing until you allow its card (ADR 0005). This only asks and words it.

/// The sheet behind a message's Rewind button: what would change, then one calm ask. A card in the conversation is the real confirmation.
struct RewindSheet: View {
    let thread: String
    let line: ChatLine
    @ObservedObject var core: CoreLink
    let pick: AgentPick?
    let close: () -> Void

    @State private var loading = true
    @State private var problem: String?
    @State private var editing = false
    @State private var edited = ""
    @State private var showDiff = false

    private var turnId: String { line.turnId ?? "" }
    private var preview: CheckpointPreviewDTO? { core.checkpointPreviews[turnId] }
    private var files: [DiffFile] { preview.map { DiffLogic.parse($0.diff) } ?? [] }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Rewind to before this message").font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
            Text(line.text).font(BC.text(13)).foregroundStyle(Tok.ink2).lineLimit(3).truncationMode(.tail)
                .padding(.horizontal, 12).padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
            Text("Your Crew buddy's files go back to how they were then. Your branch and commits stay as they are, and files git ignores are left alone.")
                .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)

            if let problem {
                Text(problem).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
            } else if loading && preview == nil {
                Text("Looking at what would change…").font(BC.text(12)).foregroundStyle(Tok.ink3)
            } else if let preview {
                fileList(preview)
            }

            if editing {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Edit the message. It is sent once the files are back.").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    TextEditor(text: $edited).font(BC.text(13)).scrollContentBackground(.hidden).foregroundStyle(Tok.ink)
                        .frame(minHeight: 70, maxHeight: 140).padding(8)
                        .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
                        .accessibilityLabel("Edited message")
                    if pick == nil { Text("Pick an agent under the message box first.").font(BC.text(12)).foregroundStyle(Tok.warning) }
                }
            }

            Text("You will be asked to confirm. Belay saves the files as they are now first, so you can undo this.")
                .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 8) {
                if !editing { GitPill(title: "Edit and resend…") { edited = line.text; editing = true } }
                Spacer(minLength: 0)
                GitPill(title: "Not now", action: close)
                if editing {
                    GitPill(title: "Rewind and send", primary: true, enabled: ready && CheckpointLogic.canSend(edited) && pick != nil) { submit(edit: true) }
                } else {
                    GitPill(title: "Rewind files", primary: true, enabled: ready) { submit(edit: false) }
                }
            }
        }
        .padding(20)
        .frame(width: 460)
        .background(BC.content)
        .onAppear { load() }
    }

    private var ready: Bool { !loading && problem == nil && (preview?.files.isEmpty == false) }

    @ViewBuilder private func fileList(_ p: CheckpointPreviewDTO) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(CheckpointLogic.summary(p.files)).font(BC.text(13, .medium)).foregroundStyle(Tok.ink)
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(p.files.prefix(200)) { f in
                        HStack(spacing: 8) {
                            Text(f.path).font(BC.mono(11)).foregroundStyle(Tok.ink).lineLimit(1).truncationMode(.middle)
                            Spacer(minLength: 8)
                            Text(CheckpointLogic.changeWord(f.change) + (f.binary ? " (binary)" : "")).font(BC.text(11)).foregroundStyle(Tok.ink3)
                        }
                        .accessibilityElement(children: .combine)
                    }
                    if p.files.count > 200 { Text("and \(p.files.count - 200) more").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                }
            }
            .frame(maxHeight: 130)
            if !p.diff.isEmpty {
                Button { withAnimation(Tok.hover) { showDiff.toggle() } } label: {
                    Text(showDiff ? "Hide the changes" : "Show the changes").font(BC.text(12)).foregroundStyle(Tok.ink2)
                }.buttonStyle(.plain).bcPointer()
                if showDiff {
                    ScrollView(.vertical) {
                        VStack(alignment: .leading, spacing: 8) {
                            Text("Green comes back, red goes away.").font(BC.text(11)).foregroundStyle(Tok.ink3)
                            ForEach(files) { f in
                                Text(f.path).font(BC.mono(11)).foregroundStyle(Tok.ink2)
                                DiffFileView(file: f)
                            }
                            if p.truncated { Text("The rest of the changes are not shown.").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                        }
                    }
                    .frame(maxHeight: 220)
                }
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
    }

    private func load() {
        guard !turnId.isEmpty else { problem = "This message has no saved point."; loading = false; return }
        core.previewCheckpoint(thread, turnId: turnId) { why in
            loading = false
            if let why { problem = why } else if core.checkpointPreviews[turnId] == nil { problem = "Could not read what would change." }
        }
    }

    private func submit(edit: Bool) {
        let done: (String?) -> Void = { why in if let why { problem = why } else { close() } }
        if edit, let pick { core.editCheckpoint(thread, turnId: turnId, text: edited.trimmingCharacters(in: .whitespacesAndNewlines), pick: pick, done: done) }
        else { core.restoreCheckpoint(thread, turnId: turnId, done: done) }
    }
}

/// In the conversation: the card to allow a rewind, and, afterwards, one calm line with Undo.
struct RewindStatus: View {
    let thread: String
    @ObservedObject var core: CoreLink
    @State private var dismissed: String?
    @State private var problem: String?

    private var cards: [PendingActionEntry] { core.pendingActions.filter { $0.workspaceId == thread && $0.kind == "checkpoint.restore" } }
    private var result: ActionResultEntry? {
        guard let r = core.actionResults[thread], r.kind == "checkpoint.restore", r.actionId != dismissed else { return nil }
        return r
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(cards) { ActionCard(action: $0, core: core) }
            if cards.isEmpty, let r = result {
                HStack(spacing: 10) {
                    Image(systemName: r.ok ? "arrow.uturn.backward" : "exclamationmark.circle").font(.system(size: 12)).foregroundStyle(r.ok ? Tok.ink3 : Tok.warning)
                    Text(problem ?? CheckpointLogic.resultLine(r.message)).font(BC.text(13)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    if r.ok, let undo = CheckpointLogic.latestUndo(core.checkpoints[thread] ?? []) {
                        GitPill(title: "Undo") { core.restoreCheckpoint(thread, turnId: undo.turnId) { problem = $0 } }
                    }
                    GitPill(title: "Dismiss") { dismissed = r.actionId; problem = nil }
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
                .accessibilityElement(children: .contain)
            }
        }
        .frame(maxWidth: 560, alignment: .leading)
    }
}
