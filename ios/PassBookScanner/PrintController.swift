import UIKit
import WebKit

/// `window.print()` on the trusted page: the page's print formatter in the system print sheet.
/// A user script replaces `window.print` with a post to this handler; it is answered only from the trusted origin.
@MainActor
final class PrintController: NSObject, WKScriptMessageHandler {
    static let messageName = "passbookPrint"
    static let script = """
      (() => { Object.defineProperty(window, 'print', { value() { window.webkit.messageHandlers.passbookPrint.postMessage(1); }, configurable: false, writable: false }); })();
      """

    var present: (UIPrintInteractionController) -> Void = { _ in }
    /// False under a locked profile: print is not on its allow-list. Read on every call.
    var isPermitted: () -> Bool = { true }
    private weak var webView: WKWebView?
    private let makeController: () -> UIPrintInteractionController
    private(set) var requests = 0
    static let minInterval: TimeInterval = 3
    private var lastPrint: Date?
    var now: () -> Date = { Date() }

    init(makeController: @escaping () -> UIPrintInteractionController = { .shared }) {
        self.makeController = makeController
    }

    func install(in content: WKUserContentController) {
        content.add(WeakScriptHandler(self), name: Self.messageName)
        content.addUserScript(WKUserScript(source: Self.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    func bind(webView: WKWebView, context: BridgeContext) {
        self.webView = webView
        present = { [weak context, weak webView] controller in
            guard let view = context?.viewController?.view ?? webView else { return }
            if UIDevice.current.userInterfaceIdiom == .pad {
                controller.present(from: CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0), in: view, animated: true)
            } else {
                controller.present(animated: true)
            }
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame,
              NavigationPolicy.isBridgeOrigin(scheme: message.frameInfo.securityOrigin.protocol,
                                              host: message.frameInfo.securityOrigin.host,
                                              port: message.frameInfo.securityOrigin.port) else { return }
        printPage()
    }

    /// Ignores a repeat call inside `minInterval`, so a page cannot loop print sheets.
    func admitRequest() -> Bool {
        let at = now()
        if let lastPrint, at.timeIntervalSince(lastPrint) < Self.minInterval {
            Log.bridge.info("print.rate_limited")
            return false
        }
        lastPrint = at
        return true
    }

    /// The one entry point. No policy here: the profile check (I8) runs before it.
    func printPage() {
        guard isPermitted() else { Log.bridge.info("print.refused"); return }
        guard let webView, NavigationPolicy.isBridgeURL(webView.url) else { return }
        guard admitRequest() else { return }
        requests += 1
        let controller = makeController()
        let info = UIPrintInfo(dictionary: nil)
        info.outputType = .general
        info.jobName = "PassBook"
        controller.printInfo = info
        controller.printFormatter = webView.viewPrintFormatter()
        present(controller)
    }
}
