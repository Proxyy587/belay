import SwiftUI

// Git hosts besides GitHub (B-085): where you paste a personal access token for GitLab, Bitbucket, Forgejo/Gitea or Azure DevOps so the
// Pull requests page can list, create and merge there. GitHub needs nothing here: it goes through your own gh. The token goes to belayd
// once (a private 0600 file) and is never shown again; this sheet only ever sees host names and whether a token is stored.

struct GitHostsSheet: View {
    @ObservedObject var core: CoreLink
    let close: () -> Void

    @State private var kind = "gitlab"
    @State private var hostname = GitHostLogic.defaultHostname("gitlab")
    @State private var token = ""
    @State private var saved: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("Git hosts").font(BC.text(15, .semibold)).foregroundStyle(Tok.ink)
                Spacer(minLength: 0)
                BCIconButton(symbol: "xmark", label: "Close", action: close)
            }
            Text("GitHub works through your gh login. For the others, paste an access token: it stays on this Mac in a private file and is only sent to that host.")
                .font(BC.text(12)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)

            if core.gitHosts.isEmpty {
                Text("No GitLab, Bitbucket, Forgejo or Azure DevOps projects yet. Add a token and they will show up when you add one.")
                    .font(BC.text(12)).foregroundStyle(Tok.ink2).fixedSize(horizontal: false, vertical: true)
            } else {
                VStack(spacing: 2) { ForEach(core.gitHosts) { hostRow($0) } }
            }

            VStack(alignment: .leading, spacing: 8) {
                Text("Add a token").font(BC.text(12, .medium)).foregroundStyle(Tok.ink3)
                BCSegmented(items: GitHostLogic.kinds.map { ($0.0, $0.1) }, selection: $kind, pad: 9)
                    .onChange(of: kind) { _, k in hostname = GitHostLogic.defaultHostname(k); saved = nil }
                field("Host name, like gitlab.com", text: $hostname, secure: false)
                field("Access token", text: $token, secure: true)
                Text(GitHostLogic.tokenHelp(kind)).font(BC.text(11)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true)
                HStack(spacing: 8) {
                    if let saved { Text(saved).font(BC.text(12)).foregroundStyle(Tok.ink2) }
                    Spacer(minLength: 0)
                    GitPill(title: "Save token", primary: true, enabled: GitHostLogic.canSave(hostname: hostname, token: token)) { save() }
                }
            }
        }
        .padding(20).frame(width: 440)
        .background(BC.frame)
        .onAppear { core.listGitHosts() }
    }

    private func hostRow(_ h: GitHostEntry) -> some View {
        HStack(spacing: 8) {
            Circle().fill(h.connected ? BC.add : Tok.warning).frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 1) {
                Text("\(GitHostLogic.name(h.kind)) · \(h.hostname)").font(BC.text(13, .medium)).foregroundStyle(Tok.ink).lineLimit(1)
                Text(detail(h)).font(BC.text(11)).foregroundStyle(Tok.ink3)
            }
            Spacer(minLength: 0)
            if h.connected { GitPill(title: "Remove token") { core.clearHostToken(kind: h.kind, hostname: h.hostname); core.listGitHosts() } }
            else { GitPill(title: "Add token") { kind = h.kind; hostname = h.hostname; saved = nil } }
        }
        .padding(.horizontal, 10).padding(.vertical, 7)
        .background(RoundedRectangle(cornerRadius: BC.rRow, style: .continuous).fill(BC.hover))
        .accessibilityElement(children: .combine)
    }

    private func detail(_ h: GitHostEntry) -> String {
        let n = h.projects == 0 ? "" : " · \(h.projects) \(h.projects == 1 ? "project" : "projects")"
        return (h.connected ? "Token saved" : "Needs a token") + n
    }

    private func field(_ placeholder: String, text: Binding<String>, secure: Bool) -> some View {
        Group {
            if secure { SecureField(placeholder, text: text) } else { TextField(placeholder, text: text) }
        }
        .textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
        .padding(.horizontal, 10).frame(height: 30)
        .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
        .onSubmit { if GitHostLogic.canSave(hostname: hostname, token: token) { save() } }
        .accessibilityLabel(placeholder)
    }

    private func save() {
        let t = token.trimmingCharacters(in: .whitespacesAndNewlines)
        core.saveHostToken(kind: kind, hostname: hostname.lowercased(), token: t)
        token = ""
        saved = "Saved for \(hostname.lowercased())."
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { core.listGitHosts() }
    }
}
