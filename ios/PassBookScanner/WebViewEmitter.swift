import Foundation
import WebKit

/// Delivers events to the page's `PassBookNative.onmessage`, only while the page is on the trusted origin.
@MainActor
final class WebViewEmitter: BridgeEmitter {
    weak var webView: WKWebView?
    private let state: BridgeState

    init(state: BridgeState) {
        self.state = state
        pageURL = { [weak self] in self?.webView?.url }
    }

    var pageURL: () -> URL? = { nil }

    /// Same source as every other gate: the main frame's URL. Shell results go to any trusted page, the rest to `/scan`.
    func shouldDeliver(_ fields: [String: Any]) -> Bool {
        NavigationPolicy.trustsPage(pageURL(), name: fields["event"] as? String)
    }

    func emit(_ fields: [String: Any]) {
        guard let webView, shouldDeliver(fields) else { return }
        #if DEBUG
        Log.bridge.debug("tx event=\((fields["event"] as? String) ?? (fields["type"] as? String) ?? "?", privacy: .public)")
        #endif
        var event = fields
        event["version"] = state.handshake.wireVersion
        guard let data = try? JSONSerialization.data(withJSONObject: event),
              let json = String(data: data, encoding: .utf8),
              let script = try? JSONSerialization.data(withJSONObject: [json]),
              let argument = String(data: script, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.PassBookNative?.onmessage?.({data:\(argument)[0]})")
    }
}
