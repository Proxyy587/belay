import Combine
import Foundation

/// What Settings → Agents shows: the engines belayd found and how to connect each (ADR 0025). Detection, status and the
/// sign-in plan are the core's decisions; this only renders them. Without the core, the pane says so.
@MainActor
final class AIAccounts: ObservableObject {
    private let link = CoreLink.shared
    var engines: [EngineRowDTO] { link.engines }
    var state: CoreLink.State { link.state }
    var signingIn: String? { link.signingIn }
    var startFailure: String? { link.startFailure }
    var insights: [String: EngineInsightDTO] { link.insights }
    var insightLoading: Set<String> { link.insightLoading }
    var providers: [ProviderSetupDTO] { link.providerSetup }
    var providerTests: [String: ProviderTestDTO] { link.providerTests }
    var providerTesting: Set<String> { link.providerTesting }

    init() {
        link.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }.store(in: &bag)
    }
    private var bag = Set<AnyCancellable>()

    func refresh() { link.refresh() }
    func test(_ id: String) { link.testProvider(id) }
    func retryCore() { link.retry() }
    func signIn(_ id: String) { link.signIn(id) }
    func cancel(_ id: String) { link.cancelSignIn(id) }
    func loadInsight(_ id: String, refresh: Bool = false) { link.loadInsight(id, refresh: refresh) }
}
