import SwiftUI
import AppKit

// Push, pull request, merge and review, in the Changes tab. belayd decides and runs; this words each outward step as a card
// (exactly the command and what it does) and sends your answer. Nothing outward runs from a button press alone (ADR 0005).

/// A small neutral pill (the primary one is the ink). Same shape as the Commit button.
struct GitPill: View {
    let title: String
    var primary = false
    var enabled = true
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(title).font(BC.text(12, .medium)).foregroundStyle(primary ? BC.frame : Tok.ink)
                .padding(.horizontal, 12).frame(height: 28)
                .background(Capsule().fill(primary ? Tok.ink : BC.hover))
                .contentShape(Capsule())
        }
        .buttonStyle(.plain).bcPointer().disabled(!enabled).opacity(enabled ? 1 : 0.35)
    }
}

/// What will happen, as the core described it, with the two answers. Asked by you or by the agent: only this answer runs it.
struct ActionCard: View {
    let action: PendingActionEntry
    let core: CoreLink

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "hand.raised").font(.system(size: 11)).foregroundStyle(Tok.warning).padding(.top, 2)
                Text(action.title).font(BC.text(13, .medium)).foregroundStyle(Tok.ink).fixedSize(horizontal: false, vertical: true)
            }
            if action.origin == "agent" {
                Text("The agent asked for this. Nothing happens unless you say so.").font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
            VStack(alignment: .leading, spacing: 4) {
                ForEach(Array(action.lines.enumerated()), id: \.offset) { i, l in
                    Text(l).font(i == 0 && action.kind != "pr.compare" && action.kind != "checkpoint.restore" ? BC.mono(11) : BC.text(12))
                        .foregroundStyle(i == 0 ? Tok.ink : Tok.ink2).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
                }
            }
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                GitPill(title: "Not now") { core.answerAction(action.id, allow: false) }
                GitPill(title: action.confirmLabel, primary: true) { core.answerAction(action.id, allow: true) }
            }
        }
        .padding(12)
        .background(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).fill(BC.card))
        .overlay(RoundedRectangle(cornerRadius: BC.rCard, style: .continuous).strokeBorder(Tok.warning.opacity(0.35), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Needs your answer: \(action.title)")
    }
}

/// The pull request chip with its checks, and the Push / Create PR / Merge row. Each button only asks the core for a card.
struct GitActionsRow: View {
    @ObservedObject var core: CoreLink
    let workspace: WorkspaceEntry
    let ahead: Int

    private enum Mode { case none, create, merge }
    @State private var mode: Mode = .none
    @State private var title = ""
    @State private var text = ""
    @State private var draft = false
    @State private var method = "merge"
    @State private var showChecks = false

    private var state: PrStateEntry? { core.prStates[workspace.id] }
    private var pr: PrEntry? { state?.pr }
    private var open: Bool { pr?.state == "open" }
    private var cards: [PendingActionEntry] { core.pendingActions.filter { $0.workspaceId == workspace.id } }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let pr { chip(pr) }
            // The fix-checks and review-thread helpers read GitHub Actions and GitHub threads through gh, so they are GitHub only.
            if let pr, pr.state == "open", pr.checksState == "fail", state?.host == nil { ciCard(pr) }
            if let pr, pr.state == "open", state?.host == nil { PrThreadsCard(core: core, workspace: workspace, prNumber: pr.number) }
            if pr == nil, let note = state?.note { Text(note).font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true) }
            HStack(spacing: 8) {
                GitPill(title: ahead > 0 ? "Push \(ahead)" : "Push") { mode = .none; core.proposeAction(workspace.id, action: "push") }
                GitPill(title: "Create PR", enabled: !open) {
                    title = title.isEmpty ? workspace.title : title
                    withAnimation(Tok.hover) { mode = mode == .create ? .none : .create }
                }
                GitPill(title: "Merge", enabled: open) { withAnimation(Tok.hover) { mode = mode == .merge ? .none : .merge } }
                Spacer(minLength: 0)
            }
            if mode == .create { createForm }
            if mode == .merge { mergeForm }
            ForEach(cards) { ActionCard(action: $0, core: core) }
            if cards.isEmpty, let r = core.actionResults[workspace.id] {
                Text(r.message).font(BC.text(12)).foregroundStyle(r.ok ? Tok.ink2 : Tok.warning).fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func chip(_ pr: PrEntry) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Button { withAnimation(Tok.hover) { showChecks.toggle() } } label: {
                    HStack(spacing: 6) {
                        Circle().fill(dot(pr.checksState)).frame(width: 7, height: 7)
                        Text(GitFlowLogic.chip(pr)).font(BC.text(12, .medium)).foregroundStyle(Tok.ink2).lineLimit(1)
                        if !pr.checks.isEmpty { Image(systemName: "chevron.down").font(.system(size: 8, weight: .bold)).foregroundStyle(Tok.ink3).rotationEffect(.degrees(showChecks ? 180 : 0)) }
                    }
                    .padding(.horizontal, 10).frame(height: 24)
                    .background(Capsule().fill(BC.hover)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().disabled(pr.checks.isEmpty)
                .accessibilityLabel("Pull request \(GitFlowLogic.chip(pr))")
                if let u = GitFlowLogic.safeURL(pr.url) {
                    Button { NSWorkspace.shared.open(u) } label: { Image(systemName: "arrow.up.forward").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().help("Open on GitHub").accessibilityLabel("Open the pull request on GitHub")
                }
                Spacer(minLength: 0)
                if pr.state == "open" {
                    let on = core.prWatching.contains(workspace.id)
                    GitPill(title: on ? "Watching" : "Watch") { core.watchPRForNotices(workspace.id, on: !on) }
                        .help(on ? "Stop telling me about this pull request" : "Tell me when checks fail, changes are requested or it is merged")
                        .accessibilityLabel(on ? "Stop watching this pull request" : "Watch this pull request for notices")
                }
            }
            if showChecks {
                VStack(alignment: .leading, spacing: 3) {
                    ForEach(pr.checks) { c in
                        HStack(spacing: 6) {
                            Circle().fill(dot(c.state)).frame(width: 6, height: 6)
                            Text(c.name).font(BC.text(12)).foregroundStyle(Tok.ink2).lineLimit(1)
                            Spacer(minLength: 4)
                            Text(c.state == "pass" ? "passed" : c.state == "fail" ? "failed" : c.state == "skipped" ? "skipped" : "running").font(BC.text(11)).foregroundStyle(Tok.ink3)
                        }
                    }
                }
                .padding(.leading, 4)
            }
        }
    }

    /// CI watch: a failing check offers to show its log tail first; sending is a separate press, never automatic.
    @State private var ciNotice: String?
    @State private var fixing = false
    private func ciCard(_ pr: PrEntry) -> some View {
        let failing = pr.checks.first { $0.state == "fail" }?.name ?? "A check"
        return VStack(alignment: .leading, spacing: 8) {
            if let log = core.ciLogs[workspace.id] {
                Text("End of the log for \(log.check)\(log.truncated ? " (shortened)" : "")").font(BC.text(12, .medium)).foregroundStyle(Tok.ink2)
                ScrollView { Text(log.text).font(.system(size: 11, design: .monospaced)).foregroundStyle(Tok.ink2).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                    .frame(maxHeight: 140).padding(8)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                Text("Secrets are hidden as far as Belay can tell. Nothing is sent until you press the button.").font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    Spacer(minLength: 0)
                    GitPill(title: "Not now") { core.dismissCI(workspace.id) }
                    GitPill(title: "Ask the Crew buddy to fix it", primary: true) {
                        guard let pick = AgentPrefs.shared.resolved(thread: workspace.id), pick.canChat else { ciNotice = "Pick an agent under the box first."; return }
                        ciNotice = nil
                        core.sendCI(workspace.id, check: log.check, pick: pick)
                    }
                }
            } else if core.ciSent[workspace.id] != nil {
                Text("Sent the failing log to the agent. Look for its reply in the chat.").font(BC.text(12)).foregroundStyle(Tok.ink2)
            } else {
                let n = pr.checks.filter { $0.state == "fail" }.count
                HStack(spacing: 8) {
                    Text(n > 1 ? "\(n) checks are failing." : "\(failing) is failing.").font(BC.text(12)).foregroundStyle(Tok.ink2)
                    Spacer(minLength: 0)
                    GitPill(title: "Show the log") { core.prepareCI(workspace.id, check: pr.checks.first { $0.state == "fail" }?.name) }
                    GitPill(title: fixing ? "Sending" : "Fix failing checks", primary: true, enabled: !fixing) {
                        guard let pick = AgentPrefs.shared.resolved(thread: workspace.id), pick.canChat else { ciNotice = "Pick an agent under the box first."; return }
                        ciNotice = nil; fixing = true
                        core.fixChecks(workspace.id, pick: pick) { why in
                            fixing = false
                            if let why { ciNotice = why }
                        }
                    }
                    .help("Sends the end of each failing log to the agent, as output to read. Nothing is pushed.")
                }
            }
            if let note = core.fixNotice[workspace.id] {
                HStack(alignment: .top, spacing: 8) {
                    Text(note).font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
                    Spacer(minLength: 0)
                    Button { core.dismissFixNotice(workspace.id) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel("Dismiss")
                }
            }
            if let ciNotice { Text(ciNotice).font(BC.text(12)).foregroundStyle(Tok.warning).fixedSize(horizontal: false, vertical: true) }
        }
    }

    private func dot(_ s: String) -> Color { s == "pass" ? BC.add : s == "fail" ? BC.remove : s == "pending" ? Tok.warning : Tok.ink3 }

    private var createForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            field("Title", text: $title, lines: 1...2)
            field("Description (optional)", text: $text, lines: 2...5)
            if state?.gh.authed == true {
                Button { draft.toggle() } label: {
                    HStack(spacing: 6) {
                        Image(systemName: draft ? "checkmark.square.fill" : "square").font(.system(size: 12)).foregroundStyle(draft ? Tok.ink : Tok.ink3)
                        Text("Open as a draft").font(BC.text(12)).foregroundStyle(Tok.ink2)
                    }
                }
                .buttonStyle(.plain).bcPointer()
            } else if let h = state?.host {
                Text("Add your \(GitHostLogic.name(h)) token under Pull requests, Git hosts, then try again.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            } else {
                Text(state?.gh.installed == true ? "gh is not signed in, so this opens GitHub's compare page." : "gh is not installed, so this opens GitHub's compare page.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
            }
            HStack { Spacer(minLength: 0); GitPill(title: "Review", primary: true, enabled: !title.trimmingCharacters(in: .whitespaces).isEmpty) {
                core.proposeAction(workspace.id, action: "pr.create", title: title, body: text, draft: draft)
                mode = .none
            } }
        }
    }

    private var mergeForm: some View {
        VStack(alignment: .leading, spacing: 8) {
            BCSegmented(items: [("merge", "Merge commit"), ("squash", "Squash"), ("rebase", "Rebase")], selection: $method)
            HStack { Spacer(minLength: 0); GitPill(title: "Review", primary: true) {
                core.proposeAction(workspace.id, action: "pr.merge", method: method)
                mode = .none
            } }
        }
    }

    private func field(_ placeholder: String, text: Binding<String>, lines: ClosedRange<Int>) -> some View {
        TextField(placeholder, text: text, axis: .vertical)
            .textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink).lineLimit(lines)
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            .accessibilityLabel(placeholder)
    }
}

// MARK: - Review comments

/// What the diff needs to take part in a review: this file's comments, and what to do with them.
struct DiffReview {
    var comments: [ReviewCommentEntry]
    var add: (_ line: Int, _ side: String, _ text: String, _ lineText: String) -> Void
    var resolve: (ReviewCommentEntry) -> Void
    var delete: (ReviewCommentEntry) -> Void
}

/// A comment under its line.
struct InlineComment: View {
    let comment: ReviewCommentEntry
    let review: DiffReview

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "text.bubble").font(.system(size: 10)).foregroundStyle(Tok.ink3).padding(.top, 2)
            Text(comment.text).font(BC.text(12)).foregroundStyle(comment.resolved ? Tok.ink3 : Tok.ink)
                .strikethrough(comment.resolved, color: Tok.ink3).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            Button { review.resolve(comment) } label: {
                Image(systemName: comment.resolved ? "arrow.uturn.backward" : "checkmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3)
            }
            .buttonStyle(.plain).bcPointer().help(comment.resolved ? "Reopen" : "Resolve").accessibilityLabel(comment.resolved ? "Reopen comment" : "Resolve comment")
            Button { review.delete(comment) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
                .buttonStyle(.plain).bcPointer().help("Delete").accessibilityLabel("Delete comment")
        }
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(BC.card)
    }
}

/// A box under a line to write a comment in.
struct CommentComposer: View {
    let done: (String?) -> Void
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            TextField("Comment on this line", text: $text, axis: .vertical)
                .textFieldStyle(.plain).bcTextCursor().font(BC.text(12)).foregroundStyle(Tok.ink).lineLimit(1...5).focused($focused)
                .padding(8).background(RoundedRectangle(cornerRadius: 6, style: .continuous).fill(BC.hover))
                .accessibilityLabel("Comment on this line")
            HStack(spacing: 8) {
                Spacer(minLength: 0)
                GitPill(title: "Cancel") { done(nil) }
                GitPill(title: "Comment", primary: true, enabled: !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) { done(text) }
            }
        }
        .padding(8).background(BC.card)
        .onAppear { focused = true }
    }
}

/// All the comments on this workspace, with Resolve and "Send to agent" (one message from the open ones, through the normal chat path).
struct ReviewList: View {
    @ObservedObject var core: CoreLink
    let workspace: WorkspaceEntry
    @State private var notice: String?

    private var comments: [ReviewCommentEntry] { core.reviews[workspace.id] ?? [] }

    var body: some View {
        if !comments.isEmpty {
            let open = GitFlowLogic.openCount(comments)
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text("Review").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                    Text(open == 0 ? "all resolved" : "\(open) open").font(BC.text(12)).foregroundStyle(Tok.ink3)
                    Spacer(minLength: 0)
                    GitPill(title: "Send to agent", primary: true, enabled: open > 0) {
                        guard let pick = AgentPrefs.shared.resolved(thread: workspace.id), pick.canChat else { notice = "Pick an agent under the box first."; return }
                        notice = nil
                        core.sendReview(workspace.id, pick: pick)
                    }
                }
                .padding(.horizontal, 4)
                if let notice { Text(notice).font(BC.text(12)).foregroundStyle(Tok.warning).padding(.horizontal, 4) }
                ForEach(comments) { c in
                    HStack(alignment: .top, spacing: 8) {
                        Button { core.updateReviewComment(workspace.id, commentId: c.id, resolved: !c.resolved) } label: {
                            Image(systemName: c.resolved ? "checkmark.circle.fill" : "circle").font(.system(size: 13)).foregroundStyle(c.resolved ? BC.add : Tok.ink3)
                        }
                        .buttonStyle(.plain).bcPointer().accessibilityLabel(c.resolved ? "Reopen comment" : "Resolve comment")
                        VStack(alignment: .leading, spacing: 2) {
                            Text("\((c.path as NSString).lastPathComponent):\(c.line)").font(BC.mono(11)).foregroundStyle(Tok.ink3).lineLimit(1)
                            Text(c.text).font(BC.text(12)).foregroundStyle(c.resolved ? Tok.ink3 : Tok.ink).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                        Button { core.deleteReviewComment(workspace.id, commentId: c.id) } label: { Image(systemName: "xmark").font(.system(size: 10, weight: .semibold)).foregroundStyle(Tok.ink3) }
                            .buttonStyle(.plain).bcPointer().help("Delete").accessibilityLabel("Delete comment")
                    }
                    .padding(.horizontal, 8).padding(.vertical, 6)
                    .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
                }
            }
        }
    }
}
