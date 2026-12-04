import UIKit
import WebKit

/// Downloads and print for the trusted page. It claims no op and lists no feature: both are plain web
/// features (`a[download]`, `window.print()`), and the contract names none for them.
///
/// Entry points for the locked-profile check (I8), each a single method with no policy of its own:
/// `admit(...)` before a download starts, `printController.printPage()` before print.
@MainActor
final class DownloadHandler: NSObject, BridgeHandler, WKDownloadDelegate {
    let ops: Set<String> = []
    let features: [String] = []

    let printController = PrintController()
    private let sink: DownloadSink
    private let sharePresenter: ActivitySharePresenter?
    private var files: [ObjectIdentifier: URL] = [:]
    private var watchers: [ObjectIdentifier: NSKeyValueObservation] = [:]

    override convenience init() {
        let presenter = ActivitySharePresenter()
        let sink = DownloadSink(presenter: presenter)
        Self.purgeOnce(sink)
        self.init(sink: sink, presenter: presenter)
    }

    init(sink: DownloadSink, presenter: ActivitySharePresenter? = nil) {
        self.sink = sink
        sharePresenter = presenter
        super.init()
    }

    private static var purged = false
    private static func purgeOnce(_ sink: DownloadSink) {
        guard !purged else { return }
        purged = true
        sink.purgeAll()
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {}

    func attach(_ context: BridgeContext) {
        sharePresenter?.bind(context)
        if let webView = context.webView { printController.bind(webView: webView, context: context) }
    }

    /// Adds the `window.print` hook. Call before the web view is created.
    func install(in content: WKUserContentController) { printController.install(in: content) }

    /// Binds the web view once it exists (the context is handed over before that).
    func bind(webView: WKWebView, context: BridgeContext) { printController.bind(webView: webView, context: context) }

    /// The single entry for every download decision. Refusals are logged by code only.
    func admit(action: NavigationInfo, source: DownloadPolicy.Source, shouldPerformDownload: Bool) -> DownloadPolicy.Verdict {
        let verdict = DownloadPolicy.admit(url: action.url, source: source, startedAsDownload: shouldPerformDownload)
        if verdict == .refuse { Log.bridge.info("download.refused") }
        return verdict
    }

    func admit(response: URLResponse, canShow: Bool, source: DownloadPolicy.Source) -> DownloadPolicy.Verdict {
        let header = (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")
        let verdict = DownloadPolicy.admit(response: response.url, source: source, contentDisposition: header,
                                           canShow: canShow, expectedLength: response.expectedContentLength)
        if verdict == .refuse { Log.bridge.info("download.refused") }
        return verdict
    }

    /// Takes over a download WebKit started.
    func adopt(_ download: WKDownload) { download.delegate = self }

    func teardown() {
        watchers.values.forEach { $0.invalidate() }
        watchers = [:]
    }

    // MARK: WKDownloadDelegate

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping @MainActor @Sendable (URL?) -> Void) {
        guard let file = sink.destination(suggestedName: suggestedFilename, expectedLength: response.expectedContentLength) else {
            Log.bridge.info("download.refused")
            completionHandler(nil)
            return
        }
        let key = ObjectIdentifier(download)
        files[key] = file
        watchers[key] = download.progress.observe(\.completedUnitCount) { [weak download] progress, _ in
            guard progress.completedUnitCount > DownloadPolicy.maxBytes else { return }
            Task { @MainActor in download?.cancel() }
        }
        completionHandler(file)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let key = ObjectIdentifier(download)
        watchers.removeValue(forKey: key)?.invalidate()
        guard let file = files.removeValue(forKey: key) else { return }
        let size = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? Int64) ?? 0
        guard size <= DownloadPolicy.maxBytes else { sink.discard(file); return }
        sink.deliver(file)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        Log.bridge.info("download.failed")
        let key = ObjectIdentifier(download)
        watchers.removeValue(forKey: key)?.invalidate()
        if let file = files.removeValue(forKey: key) { sink.discard(file) }
    }
}
