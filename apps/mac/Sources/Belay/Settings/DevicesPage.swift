import SwiftUI

// Settings, Devices (B-073, ADR 0039): let a phone or another computer see your workspaces and answer cards. Off by default.
// belayd keeps the list, the pairing code and the keys; this page only shows them. Nothing here is a login or an account.

struct DevicesPage: View {
    @ObservedObject private var extras = CampExtras.shared
    @State private var enabled = false
    @State private var host = "127.0.0.1"
    @State private var port = "7878"
    @State private var loaded = false
    @State private var bad: String?
    @State private var now = Date()
    private let tick = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    var body: some View {
        SPage(title: "Devices", subtitle: "Let a paired phone or computer see your workspaces and answer the cards waiting on you. Off until you turn it on.") {
            SGroup(title: "Listener", footer: footer) {
                SToggle(title: "Allow paired devices", detail: "Opens one port. Only devices you paired can do anything on it.", isOn: Binding(get: { enabled }, set: { enabled = $0; apply() }))
                SRow(title: "Address", detail: "127.0.0.1 is this Mac only (use an SSH tunnel). A Tailscale address reaches your tailnet.") {
                    field("127.0.0.1", $host, 180)
                }
                SRow(title: "Port", detail: bad) { field("7878", $port, 80) }
                SButton(title: "Apply changes", detail: "Address and port take effect when you apply.", label: "Apply") { apply() }
                if let s = extras.remote {
                    SInfo(title: "Status", value: s.listening.map { "Listening on \($0)" } ?? (s.error ?? "Off"))
                }
            }
            SGroup(title: "Pair a device", footer: "The code is 8 digits, works once and expires in 5 minutes. Enter it on the other device. Anyone who sees the code while it is valid can pair, so only pair over a connection you trust.") {
                if let p = extras.remote?.pairing, Date(timeIntervalSince1970: p.expiresAt / 1000) > now {
                    SRow(title: "Pairing code", detail: "Expires in \(remaining(p))") {
                        Text(p.code).font(BC.mono(20)).foregroundStyle(Tok.ink).textSelection(.enabled)
                    }
                }
                SButton(title: "New pairing code", label: "Make a code") { extras.remotePair() }
            }
            SGroup(title: "Paired devices") {
                let devices = extras.remote?.devices ?? []
                if devices.isEmpty { SRow(title: "No devices paired") { EmptyView() } }
                ForEach(devices) { d in
                    SRow(title: d.name, detail: detail(d)) {
                        Button { extras.remoteRevoke(d.id) } label: {
                            Text("Revoke").font(BC.text(12, .medium)).foregroundStyle(Tok.danger).padding(.horizontal, 12).frame(height: 28)
                                .background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.field)).contentShape(Rectangle())
                        }.buttonStyle(.plain).bcPointer().accessibilityLabel("Revoke \(d.name)")
                    }
                }
            }
        }
        .onAppear { extras.reload(); sync() }
        .onChange(of: extras.remote) { sync() }
        .onReceive(tick) { now = $0 }
    }

    private var footer: String {
        "A paired device can list workspaces and answer a card with one of the options on it. It cannot start work, send messages or run anything. Traffic is not encrypted by Belay: reach it over Tailscale or an SSH tunnel, not an open network."
    }

    private func sync() {
        guard let s = extras.remote, !loaded || s.listening != nil || !s.enabled else { return }
        if !loaded { enabled = s.enabled; host = s.host; port = String(s.port); loaded = true }
    }

    private func apply() {
        guard let n = Int(port.trimmingCharacters(in: .whitespaces)), (1...65535).contains(n) else { bad = "A port is a number from 1 to 65535."; enabled = extras.remote?.enabled ?? false; return }
        bad = nil
        extras.remoteConfigure(enabled: enabled, host: host.trimmingCharacters(in: .whitespaces).isEmpty ? "127.0.0.1" : host.trimmingCharacters(in: .whitespaces), port: n)
    }

    private func remaining(_ p: RemotePairingDTO) -> String {
        let s = max(0, Int(p.expiresAt / 1000 - now.timeIntervalSince1970))
        return "\(s / 60):" + String(format: "%02d", s % 60)
    }

    private func detail(_ d: RemoteDeviceDTO) -> String {
        let f = RelativeDateTimeFormatter(); f.unitsStyle = .short
        let seen = d.lastSeen.map { f.localizedString(for: Date(timeIntervalSince1970: $0 / 1000), relativeTo: now) } ?? "never"
        return "Paired \(f.localizedString(for: Date(timeIntervalSince1970: d.createdAt / 1000), relativeTo: now)), last seen \(seen)"
    }

    private func field(_ prompt: String, _ text: Binding<String>, _ width: CGFloat) -> some View {
        TextField(prompt, text: text).textFieldStyle(.plain).bcTextCursor().font(BC.mono(12)).foregroundStyle(Tok.ink)
            .padding(.horizontal, 10).frame(width: width, height: 28).background(RoundedRectangle(cornerRadius: 8, style: .continuous).fill(BC.hover))
    }
}
