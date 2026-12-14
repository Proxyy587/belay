import SwiftUI

// "Open a PR or branch as a workspace": one quiet field. A number, a GitHub pull request address or a branch name; belayd finds it,
// makes (or finds) the workspace, and this opens it. Anything that goes wrong is one calm line under the field.
struct OpenRefField: View {
    @ObservedObject private var core = CoreLink.shared
    /// The project a branch belongs to (a PR address finds its own).
    let projectId: String?
    var onOpen: (String) -> Void
    @State private var text = ""

    private var busy: Bool { if case .busy = core.openRef { return true } else { return false } }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.triangle.pull").font(.system(size: 12)).foregroundStyle(Tok.ink3)
                TextField("", text: $text, prompt: Text("PR number, PR link or branch name").foregroundStyle(Tok.ink3))
                    .textFieldStyle(.plain).bcTextCursor().font(BC.text(13)).foregroundStyle(Tok.ink)
                    .onSubmit(go)
                    .onChange(of: text) { _, _ in if case .failed = core.openRef { core.resetOpenRef() } }
                    .accessibilityLabel("Open a PR or branch as a workspace")
                Button(action: go) {
                    Text(busy ? "Opening…" : "Open").font(BC.text(12, .medium)).foregroundStyle(Tok.ink)
                        .padding(.horizontal, 12).frame(height: 26).background(Capsule().fill(BC.selected)).contentShape(Capsule())
                }
                .buttonStyle(.plain).bcPointer().disabled(busy || text.trimmingCharacters(in: .whitespaces).isEmpty)
                .opacity(text.trimmingCharacters(in: .whitespaces).isEmpty ? 0.5 : 1)
            }
            .padding(.horizontal, 12).frame(height: 36)
            .background(RoundedRectangle(cornerRadius: 10, style: .continuous).fill(BC.field))
            if case .failed(let why) = core.openRef {
                Text(why).font(BC.text(12)).foregroundStyle(Tok.warning).lineLimit(1).truncationMode(.tail).padding(.horizontal, 4)
            }
        }
        .onChange(of: core.openRef) { _, new in
            if case .opened(let id) = new { text = ""; core.resetOpenRef(); onOpen(id) }
        }
        .onDisappear { core.resetOpenRef() }
    }

    private func go() {
        guard !busy else { return }
        core.openPullOrBranch(text, projectId: projectId)
    }
}
