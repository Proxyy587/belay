import SwiftUI

// Connectors, the service rows (ADR 0053): a name, a status dot (Connected, Sign in, Needs setup, Error), the account once connected and
// ONE button. belayd runs every sign-in (browser, your own gh, a provider's OAuth); this file only shows what it said and sends the click.
// Tokens never come here: a reply carries state and an account name, nothing else.

struct LoginDTO: Decodable, Equatable, Identifiable {
    let id: String
    let name: String
    let state: String
    let account: String?
    let note: String?
    let setup: String?
    let how: String        // browser | cli | token
    let code: String?
    let canDisconnect: Bool
}
private struct LoginsData: Decodable { let logins: [LoginDTO] }
private struct SignInData: Decodable { let id: String; let ok: Bool; let error: String?; let kind: String? }
private struct LoginWhy: Decodable { let why: String }
private struct LoginEnv<T: Decodable>: Decodable { let data: T }

@MainActor
final class ServiceRowsStore: ObservableObject {
    static let shared = ServiceRowsStore()
    @Published private(set) var logins: [LoginDTO] = []
    @Published var notice: String?
    private var core: CoreLink { CoreLink.shared }

    func load() { core.request("logins.list") }
    func connect(_ id: String) { notice = nil; core.request("logins.connect", ["id": id]) }
    func disconnect(_ id: String) { notice = nil; core.request("logins.disconnect", ["id": id]) }
    func token(_ id: String, _ token: String) { notice = nil; core.request("logins.token", ["id": id, "token": token]) }

    func receive(_ type: String, _ data: Data) {
        let dec = JSONDecoder()
        switch type {
        case "logins.result": if let r = try? dec.decode(LoginEnv<LoginsData>.self, from: data) { logins = r.data.logins }
        case "logins.refused": if let r = try? dec.decode(LoginEnv<LoginWhy>.self, from: data) { notice = r.data.why }
        case "connectors.signin.result": core.request("connectors.list")   // the row itself follows connectors.result
        default: break
        }
    }
}

extension ServiceStatus {
    @MainActor var dot: Color {
        switch self {
        case .connected: return Tok.live
        case .signIn: return Tok.ink3
        case .needsSetup: return Tok.warning
        case .error: return Tok.danger
        case .waiting: return Tok.accent
        }
    }
}

/// One service: name, dot and status word, a line of detail, one button.
struct ServiceRowView: View {
    let name: String
    let status: ServiceStatus?
    let detail: String
    var button: String
    var buttonEnabled = true
    var destructive = false
    let action: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(spacing: 8) {
                    Text(name).font(BC.text(14, .medium)).foregroundStyle(Tok.ink)
                    if let status {
                        HStack(spacing: 5) {
                            Circle().fill(status.dot).frame(width: 7, height: 7)
                            Text(status.label).font(BC.text(12)).foregroundStyle(Tok.ink3)
                        }.accessibilityElement(children: .combine).accessibilityLabel("\(name): \(status.label)")
                    }
                }
                Text(detail).font(BC.text(12.5)).foregroundStyle(Tok.ink3).fixedSize(horizontal: false, vertical: true).lineLimit(3)
            }
            Spacer(minLength: 12)
            Button(action: action) {
                Text(button).font(BC.text(12, .medium)).foregroundStyle(buttonEnabled ? (destructive ? Tok.danger : Tok.ink) : Tok.ink3)
                    .padding(.horizontal, 14).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            }.buttonStyle(.plain).bcPointer().disabled(!buttonEnabled).accessibilityLabel("\(button) \(name)")
        }
        .padding(.vertical, 10)
    }
}

/// The five services Belay already talks to. Discord and Telegram show a token field only after Connect opened the provider's page.
struct LoginsGroup: View {
    @ObservedObject private var store = ServiceRowsStore.shared
    @State private var pasting: String?
    @State private var pasted = ""

    var body: some View {
        SGroup(title: "Services", footer: store.notice ?? "Connect opens the provider's own page in your browser. Belay shows Connected only after the provider confirms it, and keeps tokens in the Keychain or a private file.") {
            ForEach(store.logins) { l in
                let s = ServiceStatusLogic.login(l.state)
                VStack(alignment: .leading, spacing: 6) {
                    ServiceRowView(name: l.name, status: s, detail: detail(l, s), button: l.state == "connected" && !l.canDisconnect ? "Connected" : s.button,
                                   buttonEnabled: s.buttonEnabled && !(l.state == "connected" && !l.canDisconnect), destructive: s == .connected) {
                        switch s {
                        case .connected: store.disconnect(l.id)
                        case .waiting: break
                        default:
                            store.connect(l.id)
                            if l.how == "token" { pasting = l.id; pasted = "" }
                        }
                    }
                    if let code = l.code, s == .waiting {
                        Text("One-time code: \(code)").font(BC.mono(15)).foregroundStyle(Tok.ink).textSelection(.enabled)
                    }
                    if pasting == l.id, s != .connected { tokenField(l) }
                }
            }
            if store.logins.isEmpty { Text("Asking belayd…").font(BC.text(12.5)).foregroundStyle(Tok.ink3).padding(.vertical, 10) }
        }
        .onAppear { store.load() }
    }

    private func detail(_ l: LoginDTO, _ s: ServiceStatus) -> String {
        let hint: String
        switch l.how {
        case "cli": hint = "Signs in with your own GitHub command line. Belay never sees the token."
        case "token": hint = "Opens the provider's page; you make a bot there and paste its token."
        default: hint = "Signs in with your browser."
        }
        return ServiceStatusLogic.detail(status: s, account: l.account, note: l.note, setup: l.setup, hint: hint)
    }

    private func tokenField(_ l: LoginDTO) -> some View {
        HStack(spacing: 8) {
            SecureField("Paste the bot token", text: $pasted).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
                .padding(.horizontal, 10).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
            Button {
                store.token(l.id, pasted); pasted = ""; pasting = nil
            } label: {
                Text("Save").font(BC.text(12, .medium)).foregroundStyle(Tok.ink).padding(.horizontal, 12).frame(height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field))
            }.buttonStyle(.plain).bcPointer().disabled(pasted.trimmingCharacters(in: .whitespaces).count < 10)
        }
    }
}
