import Foundation
import WebKit

/// Delivers events to the page's `PassBookNative.onmessage`, only while the page is on the trusted origin.
@MainActor
final class WebViewEmitter: BridgeEmitter {
    weak var webView: WKWebView?
    private let state: BridgeState

    init(state: BridgeState) { self.state = state }

    func emit(_ fields: [String: Any]) {
        guard let webView, NavigationPolicy.isBridgeURL(webView.url), NavigationPolicy.isScanPath(webView.url?.path) else { return }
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
