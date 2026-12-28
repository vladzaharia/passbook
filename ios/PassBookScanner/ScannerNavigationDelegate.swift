import UIKit
import WebKit

/// The scanner web view's navigation and UI delegate. Every way into a load (a main-frame navigation, a
/// frame, a new window, `createWebViewWith`) goes through `NavigationPolicy.plan`, after the bridge handlers
/// had their say, so no path skips the sign-in intercept or the issuer cancel.
@MainActor
final class ScannerNavigationDelegate: NSObject, WKNavigationDelegate, WKUIDelegate {
    weak var webView: WKWebView?
    private let router: BridgeRouter
    private let load: LoadStateController
    private let camera: CameraPermissionController
    private let scanURL: () -> URL
    private let pageFinished: () -> Void
    private let openExternally: (URL) -> Void
    /// The profile's navigation mode, read on every action so a type change applies at once.
    var navigationMode: () -> DeviceModeProfile.Navigation = { .app }
    /// Set by the view controller; nil leaves every navigation to the policy, as before downloads.
    var downloads: DownloadHandler?

    init(router: BridgeRouter, load: LoadStateController, camera: CameraPermissionController,
         scanURL: @escaping () -> URL, pageFinished: @escaping () -> Void,
         openExternally: @escaping (URL) -> Void = { UIApplication.shared.open($0) }) {
        self.router = router
        self.load = load
        self.camera = camera
        self.scanURL = scanURL
        self.pageFinished = pageFinished
        self.openExternally = openExternally
    }

    private let blankWaiter = BlankWaiter()
    private var blankingAllowed = false
    private var pendingMainPath: String?
    private var mainNavigationInFlight = false

    /// Stops the page and loads `about:blank`, then returns once it committed (or after a short grace). The
    /// release path wipes only after this, so nothing live can write its state back.
    func blank() async {
        guard let webView else { return }
        webView.stopLoading()
        blankingAllowed = true
        defer { blankingAllowed = false }
        await blankWaiter.wait(grace: 1_500_000_000) { webView.load(URLRequest(url: URL(string: "about:blank")!)) }
    }

    /// The plan for an action, with the handlers' verdict applied.
    func plan(for action: WKNavigationAction) -> NavigationPolicy.Plan {
        if blankingAllowed, action.request.url?.absoluteString == "about:blank" { return .allow }
        // A locked profile skips the handlers' verdicts and the sign-in intercept altogether.
        if navigationMode() == .scanOnly { return ScanOnlyNavigation.plan(NavigationInfo(action)) }
        return NavigationPolicy.plan(NavigationInfo(action), routed: router.decideNavigation(action), scan: scanURL())
    }

    private func perform(_ plan: NavigationPolicy.Plan, original: URLRequest?) {
        switch plan {
        case .allow: break
        case .cancel:
            Log.bridge.info("nav.blocked")
            if navigationMode() == .scanOnly,
               ScanOnlyNavigation.showsErrorAfterCancel(currentURL: webView?.url, hasCover: load.hasCover) { load.showError() }
        case .refuse:
            Log.bridge.info("nav.blocked")
            if load.hasCover || !NavigationPolicy.isBridgeURL(webView?.url) { load.showError() }
        case .load(let url):
            webView?.load(original?.url == url ? original! : URLRequest(url: url))
        case .openExternally(let url):
            openExternally(url)
            // The scanner page stays up. If there is none (a redirect on first load), offer Reload.
            if !NavigationPolicy.isBridgeURL(webView?.url) { load.showError() }
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        if let downloads, navigationMode() != .scanOnly {
            let source = DownloadPolicy.Source(navigationAction.sourceFrame.securityOrigin)
            let isBlobOrData = ["blob", "data"].contains(navigationAction.request.url?.scheme?.lowercased())
            if navigationAction.shouldPerformDownload || isBlobOrData {
                switch downloads.admit(action: NavigationInfo(navigationAction), source: source,
                                       shouldPerformDownload: navigationAction.shouldPerformDownload) {
                case .download: decisionHandler(.download)
                default: decisionHandler(.cancel)
                }
                return
            }
        }
        let plan = plan(for: navigationAction)
        if plan == .allow {
            if navigationAction.targetFrame?.isMainFrame == true, !mainNavigationInFlight {
                pendingMainPath = SharedCapturePaths.raw(navigationAction.request.url)
            }
            decisionHandler(.allow)
        } else {
            decisionHandler(.cancel)
            perform(plan, original: navigationAction.request)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let plan = plan(for: navigationAction)
        if plan != .allow { perform(plan, original: navigationAction.request) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationResponsePolicy) -> Void) {
        if navigationMode() == .scanOnly {
            // A locked profile never downloads: downloads and print stay out of reach.
            if navigationResponse.isForMainFrame {
                let http = navigationResponse.response as? HTTPURLResponse
                let disposition = http?.value(forHTTPHeaderField: "Content-Disposition")
                guard ScanOnlyNavigation.allowsResponse(canShowMIMEType: navigationResponse.canShowMIMEType, contentDisposition: disposition) else {
                    Log.bridge.info("nav.blocked")
                    decisionHandler(.cancel)
                    return
                }
            }
        } else {
            let failed = ((navigationResponse.response as? HTTPURLResponse)?.statusCode ?? 200) >= 400
            if let downloads, !failed {
                let source = DownloadPolicy.Source(url: webView.url)
                switch downloads.admit(response: navigationResponse.response, canShow: navigationResponse.canShowMIMEType, source: source) {
                case .download: decisionHandler(.download); return
                case .refuse: decisionHandler(.cancel); return
                case .notADownload: break
                }
            }
        }
        guard navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse,
              ResponsePolicy.isFailure(statusCode: http.statusCode, path: http.url?.path) else { decisionHandler(.allow); return }
        Log.bridge.error("load.status")
        decisionHandler(.cancel)
        load.removeCover()
        load.showError()
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        downloads?.adopt(download)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        downloads?.adopt(download)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        router.context.mainDocumentPath = mainNavigationInFlight ? nil : pendingMainPath
        pendingMainPath = nil
        mainNavigationInFlight = true
        router.pageStarted()
    }

    func webView(_ webView: WKWebView, didReceiveServerRedirectForProvisionalNavigation navigation: WKNavigation!) {
        // A redirect is not the document the native caller chose, even when its final path looks valid.
        router.context.invalidateDocument()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        pendingMainPath = nil
        mainNavigationInFlight = false
        router.context.mainDocumentPath = nil
        Log.bridge.error("web.terminated")
        router.webContentTerminated()
        load.processTerminated()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pendingMainPath = nil
        mainNavigationInFlight = false
        if blankWaiter.isWaiting {
            // Only the blank page's own commit ends the wait; any other finish is a stale load.
            if webView.url?.absoluteString == "about:blank" { blankWaiter.finish() }
            return
        }
        pageFinished()
        load.pageFinished()
        router.pageLoaded()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        pendingMainPath = nil
        mainNavigationInFlight = false
        router.context.mainDocumentPath = nil
        failed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        pendingMainPath = nil
        mainNavigationInFlight = false
        router.context.mainDocumentPath = nil
        failed(error)
    }

    /// Cancelled and policy-interrupted loads are not failures.
    private func failed(_ error: Error) {
        let nsError = error as NSError
        let benign = (nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled)
            || (nsError.domain == "WebKitErrorDomain" && nsError.code == 102)
        guard !benign else { return }
        load.removeCover()
        Log.bridge.error("load.failed")
        router.pageFailed(error)
        load.showError()
    }

    // WebKit's own defaults for the page's dialogs, so none of them can block the web view or hang the app:
    // alert is dismissed, confirm answers no, prompt answers nothing.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable () -> Void) { completionHandler() }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor @Sendable (Bool) -> Void) { completionHandler(false) }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor @Sendable (String?) -> Void) { completionHandler(nil) }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        camera.requestCapture(origin: origin, frame: frame, type: type, decisionHandler: decisionHandler)
    }
}
