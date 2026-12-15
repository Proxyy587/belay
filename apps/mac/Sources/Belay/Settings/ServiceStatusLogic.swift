import Foundation

/// What a service row says and which one button it has (Settings, Connectors). Pure rules with no UI, so the self-test can compile this file alone.
/// A row is `connected` only when belayd said so after the provider confirmed it; nothing here invents a state.
enum ServiceStatus: Equatable {
    case connected, signIn, needsSetup, error, waiting

    var label: String {
        switch self {
        case .connected: return "Connected"
        case .signIn: return "Sign in"
        case .needsSetup: return "Needs setup"
        case .error: return "Error"
        case .waiting: return "Waiting"
        }
    }
    /// The one button: Disconnect when connected, Cancel while the browser is open, otherwise Connect. Needs setup has no working button.
    var button: String {
        switch self {
        case .connected: return "Disconnect"
        case .waiting: return "Cancel"
        case .signIn, .error, .needsSetup: return "Connect"
        }
    }
    var buttonEnabled: Bool { self != .needsSetup }
}

enum ServiceStatusLogic {
    /// A provider login row (`logins.result`): connected | signin | signing-in | needs-setup | error.
    static func login(_ state: String) -> ServiceStatus {
        switch state {
        case "connected": return .connected
        case "signing-in": return .waiting
        case "needs-setup": return .needsSetup
        case "error": return .error
        default: return .signIn
        }
    }

    /// A connector. `auth` is belayd's sign-in state; `probeOK` is the last Check (nil when not checked yet).
    static func connector(auth: String?, errorKind: String?, probeOK: Bool?, probing: Bool) -> ServiceStatus {
        switch auth ?? "none" {
        case "signing-in": return .waiting
        case "signed-in": return probeOK == false ? .error : .connected
        case "expired": return .signIn
        case "needs-signin": return errorKind == nil ? .signIn : .error
        default:
            if probing { return .waiting }
            guard let ok = probeOK else { return .waiting }
            return ok ? .connected : .error
        }
    }

    /// The words under a row's name: the account when connected, otherwise what to do or what went wrong.
    static func detail(status: ServiceStatus, account: String?, note: String?, setup: String?, hint: String) -> String {
        switch status {
        case .connected: return [account, note].compactMap { $0 }.filter { !$0.isEmpty }.first ?? hint
        case .needsSetup: return setup ?? note ?? hint
        case .error, .waiting, .signIn: return note ?? hint
        }
    }
}
