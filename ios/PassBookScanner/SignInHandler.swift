import Foundation
import WebKit

/// How a system auth session ended.
enum AuthSessionResult: Equatable {
    case callback(URL)
    case cancelled
    case failed
    /// Nothing to present the sheet on.
    case unavailable
}

/// The system auth session (`ASWebAuthenticationSession`), behind a seam so tests need no UI.
@MainActor
protocol AuthSessionRunning: AnyObject {
    /// Ephemeral: the IdP login is fresh and leaves no cookies behind. Ends on the https link `host` + `path`.
    func run(url: URL, callbackHost: String, callbackPath: String) async -> AuthSessionResult
    /// Dismisses the sheet; a pending `run` returns `.cancelled`.
    func cancel()
}

/// The WebView's cookie jar and loader, behind a seam. The binding cookie must be in the same jar the
/// exchange request is sent from.
@MainActor
protocol SignInWebPort: AnyObject {
    func setBindingCookie(_ value: String) async -> Bool
    func clearBindingCookie() async
    func load(_ request: URLRequest)
}

/// `signIn`: Polaris ID in the system auth session, then the one-time handoff code traded for the session
/// cookie in the WebView (design §2.2). The code is held in a local until the exchange request is built and
/// never logged or stored. Success navigates the page, so only a failed flow sends `signInEnded`.
@MainActor
final class SignInHandler: BridgeHandler {
    let ops: Set<String> = ["signIn"]
    let features: [String] = ["nativeSignIn"]

    /// A flow's own limit: the server's pending flow lives 10 minutes.
    static let flowTimeout: Duration = .seconds(600)

    private let auth: AuthSessionRunning
    private let endpoints: SignInEndpoints
    private let timeout: Duration
    private let makeSecrets: () -> SignInSecrets
    private weak var port: SignInWebPort?
    private var emitter: BridgeEmitter?
    private var flow: Flow?

    private final class Flow {
        let request: SignInRequest
        let secrets: SignInSecrets
        var timedOut = false
        var task: Task<Void, Never>?
        var timer: Task<Void, Never>?
        init(request: SignInRequest, secrets: SignInSecrets) { self.request = request; self.secrets = secrets }
    }

    init(auth: AuthSessionRunning, port: SignInWebPort? = nil, endpoints: SignInEndpoints = .canonical,
         timeout: Duration = SignInHandler.flowTimeout,
         makeSecrets: @escaping () -> SignInSecrets = { SignInSecrets.generate() }) {
        self.auth = auth
        self.port = port
        self.endpoints = endpoints
        self.timeout = timeout
        self.makeSecrets = makeSecrets
    }

    var inFlight: Bool { flow != nil }
    /// The running flow, for tests that wait for it.
    var running: Task<Void, Never>? { flow?.task }

    func bind(port: SignInWebPort) { self.port = port }

    func attach(_ context: BridgeContext) { emitter = context.emitter }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard message.ready else { return }
        guard let request = SignInRequest.parse(message.body) else {
            if let id = message.body["id"] as? String, (1...100).contains(id.count) { end(id: id, .failed) }
            return
        }
        start(request)
    }

    /// A tapped link to `/auth/oidc/start` runs the same flow; the page learns nothing on failure beyond
    /// the event, so it stays where it was.
    func decidePolicy(for action: WKNavigationAction) -> BridgeNavigationDecision? {
        guard action.navigationType == .linkActivated || action.navigationType == .formSubmitted,
              let request = OidcStartLink.request(for: action.request.url) else { return nil }
        start(request)
        return .cancel
    }

    func pageStarted() { abandon() }
    func webContentTerminated() { abandon() }
    func teardown() { abandon() }

    /// The return link arrived by universal link instead of through the session (a tap on the return page).
    /// Only an unexpired flow with a matching `state` completes; with none pending the link is ignored, so a
    /// cold start or a stray link never exchanges anything.
    func completeFromLink(_ url: URL) {
        guard let flow, case .code(let code) = endpoints.parseReturn(url, state: flow.secrets.state) else { return }
        auth.cancel()
        flow.task?.cancel()
        finish(flow, code: code)
    }

    private func start(_ request: SignInRequest) {
        guard flow == nil else { end(id: request.id, .failed); return }
        guard port != nil else { end(id: request.id, .unavailable); return }
        let flow = Flow(request: request, secrets: makeSecrets())
        self.flow = flow
        flow.timer = Task { @MainActor [weak self, weak flow] in
            guard let self else { return }
            try? await Task.sleep(for: timeout)
            guard !Task.isCancelled, let flow, self.flow === flow else { return }
            flow.timedOut = true
            auth.cancel()
        }
        flow.task = Task { @MainActor [weak self, weak flow] in
            guard let self, let flow else { return }
            await run(flow)
        }
    }

    private func run(_ flow: Flow) async {
        guard let port, await port.setBindingCookie(flow.secrets.binding) else {
            await fail(flow, .failed)
            return
        }
        let url = endpoints.startURL(flow.request, secrets: flow.secrets)
        let result = await auth.run(url: url, callbackHost: endpoints.host, callbackPath: SignInEndpoints.returnPath)
        guard self.flow === flow else { return }
        switch result {
        case .callback(let link):
            switch endpoints.parseReturn(link, state: flow.secrets.state) {
            case .code(let code): finish(flow, code: code)
            case .stateMismatch: await fail(flow, .failed, code: "STATE_MISMATCH")
            case .unverified: await fail(flow, .failed, code: "LINK_UNVERIFIED")
            }
        case .cancelled: await fail(flow, flow.timedOut ? .failed : .cancelled)
        case .failed: await fail(flow, .failed)
        case .unavailable: await fail(flow, .unavailable)
        }
    }

    /// Builds the exchange request and hands it to the WebView. The flow is over before the load starts, so
    /// the navigation's own reset does not read as an abandoned flow.
    private func finish(_ flow: Flow, code: String) {
        let request = endpoints.exchangeRequest(code: code, verifier: flow.secrets.verifier)
        self.flow = nil
        flow.timer?.cancel()
        port?.load(request)
    }

    private func fail(_ flow: Flow, _ outcome: Outcome, code: String? = nil) async {
        guard self.flow === flow else { return }
        self.flow = nil
        flow.timer?.cancel()
        await port?.clearBindingCookie()
        end(id: flow.request.id, outcome, code: code)
    }

    /// The page went away mid-flow: nothing to report to, so end the sheet and drop the cookie.
    private func abandon() {
        guard let flow else { return }
        self.flow = nil
        flow.timer?.cancel()
        flow.task?.cancel()
        auth.cancel()
        let port = port
        Task { @MainActor in await port?.clearBindingCookie() }
    }

    enum Outcome: String { case cancelled, failed, unavailable }

    private func end(id: String, _ outcome: Outcome, code: String? = nil) {
        var fields: [String: Any] = ["event": "signInEnded", "outcome": outcome.rawValue]
        if let code { fields["code"] = code }
        emitter?.result(id: id, fields: fields)
    }
}
