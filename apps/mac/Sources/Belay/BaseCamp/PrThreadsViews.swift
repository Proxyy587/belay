import SwiftUI

// Review threads on a workspace's pull request (B-088). belayd reads them through the user's own gh. "Address comments" sends the open
// ones to the agent as quoted feedback; Reply and Resolve write to GitHub, so each only asks for a card and runs when you allow it (ADR 0005).
// Reviewers' words are other people's text: shown as plain text, never as markup.

struct PrThreadsCard: View {
    @ObservedObject var core: CoreLink
    let workspace: WorkspaceEntry
    let prNumber: Int

    @State private var loading = false
    @State private var problem: String?
    @State private var notice: String?
    @State private var sending = false
    @State private var showResolved = false
    @State private var replying: String?
    @State private var draft = ""
    @State private var rowProblem: [String: String] = [:]

    private var entry: PrThreadsEntry? { core.prThreads[workspace.id] }
    private var open: [PrThreadEntry] { GitFlowLogic.openThreads(entry?.threads ?? []) }
    private var resolved: [PrThreadEntry] { (entry?.threads ?? []).filter { $0.resolved } }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            header
            if let problem {
                HStack(alignment: .top, spacing: 8) {
                    Text(problem).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    GitPill(title: "Try again") { reload() }
                }
            } else if entry == nil {
                Text(loading ? "Reading review threads..." : "").font(BC.text(12)).foregroundStyle(Tok.ink3)
            } else if open.isEmpty {
                Text(resolved.isEmpty ? "No review threads on this pull request." : "All \(resolved.count) \(resolved.count == 1 ? "thread is" : "threads are") resolved.").font(BC.text(12)).foregroundStyle(Tok.ink3)
            }
            if let notice { Text(notice).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true) }
            ForEach(open) { row($0) }
            if !resolved.isEmpty && !open.isEmpty {
                Button { withAnimation(Tok.hover) { showResolved.toggle() } } label: {
                    Text(showResolved ? "Hide resolved" : "\(resolved.count) resolved").font(BC.text(11)).foregroundStyle(Tok.ink3)
                }.buttonStyle(.plain).bcPointer()
            }
            if showResolved { ForEach(resolved) { row($0) } }
        }
        .task(id: "\(workspace.id)#\(prNumber)") { reload() }
        .onChange(of: core.actionResults[workspace.id]?.actionId) { _, _ in
            // A reply or a resolve just ran: read the threads again so the list matches GitHub.
            if let k = core.actionResults[workspace.id]?.kind, k.hasPrefix("pr.thread.") { reload() }
        }
    }

    private var header: some View {
        HStack(spacing: 8) {
            Text("Review threads").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
            if entry != nil { Text(open.isEmpty ? "none open" : "\(open.count) open").font(BC.text(12)).foregroundStyle(Tok.ink3) }
            Spacer(minLength: 0)
            if loading { ProgressView().controlSize(.small).scaleEffect(0.7) }
            else { Button { reload() } label: { Image(systemName: "arrow.clockwise").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }.buttonStyle(.plain).bcPointer().help("Read the threads again").accessibilityLabel("Refresh review threads") }
            GitPill(title: sending ? "Sending" : "Address comments", primary: true, enabled: !open.isEmpty && !sending) {
                guard let pick = AgentPrefs.shared.resolved(thread: workspace.id), pick.canChat else { notice = "Pick an agent under the box first."; return }
                notice = nil; sending = true
                core.addressThreads(workspace.id, pick: pick) { why in
                    sending = false
                    notice = why ?? "Sent \(open.count == 1 ? "the open thread" : "\(open.count) open threads") to the agent. Look for its reply in the chat."
                }
            }
            .help("Sends the open threads to the agent as feedback to read. Nothing is posted or pushed.")
        }
    }

    private func row(_ t: PrThreadEntry) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 6) {
                Text(GitFlowLogic.threadWhere(t)).font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                if t.outdated { Text("outdated").font(BC.text(11)).foregroundStyle(Tok.ink3) }
                Spacer(minLength: 0)
            }
            ForEach(Array(t.comments.prefix(3).enumerated()), id: \.offset) { _, c in
                VStack(alignment: .leading, spacing: 1) {
                    Text(c.author).font(BC.text(11, .medium)).foregroundStyle(Tok.ink3)
                    Text(c.body).font(BC.text(12)).foregroundStyle(t.resolved ? Tok.ink3 : Tok.ink).lineLimit(5).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                }
            }
            if t.comments.count > 3 { Text("and \(t.comments.count - 3) more").font(BC.text(11)).foregroundStyle(Tok.ink3) }
            if !t.resolved {
                if replying == t.id {
                    TextField("Reply", text: $draft, axis: .vertical)
                        .textFieldStyle(.plain).bcTextCursor().font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1...5)
                        .padding(8).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.frame))
                        .accessibilityLabel("Reply to the thread")
                    HStack(spacing: 8) {
                        Spacer(minLength: 0)
                        GitPill(title: "Cancel") { replying = nil; draft = "" }
                        GitPill(title: "Review reply", primary: true, enabled: !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) {
                            core.replyToThread(workspace.id, threadId: t.id, body: draft) { why in
                                if let why { rowProblem[t.id] = why } else { rowProblem[t.id] = nil; replying = nil; draft = "" }
                            }
                        }
                    }
                } else {
                    HStack(spacing: 8) {
                        GitPill(title: "Reply") { replying = t.id; draft = ""; rowProblem[t.id] = nil }
                        GitPill(title: "Resolve") {
                            core.resolveThread(workspace.id, threadId: t.id) { why in rowProblem[t.id] = why }
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
            if let p = rowProblem[t.id] { Text(p).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true) }
        }
        .padding(10)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
        .accessibilityElement(children: .contain)
    }

    private func reload() {
        guard !loading else { return }
        loading = true
        core.loadThreads(workspace.id) { why in
            loading = false
            problem = why
        }
    }
}
