import UIKit

/// Where a finished file goes. The app shows a share sheet; tests use a fake.
@MainActor
protocol SharePresenting: AnyObject {
    /// Presents the file and calls `done` once, when the sheet closes. False when nothing could be shown (`done` is not called).
    func present(file: URL, done: @escaping @MainActor () -> Void) -> Bool
}

/// Temp files for downloads: one folder per download under one root, always deleted after the share sheet or on failure.
@MainActor
final class DownloadSink {
    private let root: URL
    private let presenter: SharePresenting
    private let fileManager: FileManager

    init(presenter: SharePresenting, root: URL = FileManager.default.temporaryDirectory.appendingPathComponent("PassBookDownloads"),
         fileManager: FileManager = .default) {
        self.presenter = presenter
        self.root = root
        self.fileManager = fileManager
    }

    /// A fresh path for the file, or nil when the declared size is over the cap.
    func destination(suggestedName: String?, expectedLength: Int64) -> URL? {
        guard !DownloadPolicy.exceedsCap(expectedLength) else { return nil }
        let folder = root.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try fileManager.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            Log.bridge.error("download.folder_failed")
            return nil
        }
        return folder.appendingPathComponent(DownloadPolicy.sanitizedName(suggestedName))
    }

    /// Hands the finished file over. Returns whether the share sheet is up.
    @discardableResult
    func deliver(_ file: URL) -> Bool {
        let shown = presenter.present(file: file) { [weak self] in self?.discard(file) }
        if !shown { discard(file) }
        return shown
    }

    /// Deletes the file and its folder.
    func discard(_ file: URL) {
        let folder = file.deletingLastPathComponent()
        guard folder.deletingLastPathComponent().standardizedFileURL == root.standardizedFileURL else { return }
        remove(folder)
    }

    /// Leftovers from a run that ended mid-download. Once per launch: another scene may be downloading.
    func purgeAll() { remove(root) }

    private func remove(_ url: URL) {
        guard fileManager.fileExists(atPath: url.path) else { return }
        do { try fileManager.removeItem(at: url) } catch { Log.bridge.error("download.cleanup_failed") }
    }
}

/// The share sheet over the scanner, anchored in the middle on iPad.
@MainActor
final class ActivitySharePresenter: SharePresenting {
    private weak var context: BridgeContext?

    init(context: BridgeContext? = nil) { self.context = context }

    func bind(_ context: BridgeContext) { self.context = context }

    func present(file: URL, done: @escaping @MainActor () -> Void) -> Bool {
        guard var top = context?.viewController, top.viewIfLoaded?.window != nil else { return false }
        let anchor = top.view!
        while let next = top.presentedViewController { top = next }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, _, _, _ in Task { @MainActor in done() } }
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = anchor
            popover.sourceRect = CGRect(x: anchor.bounds.midX, y: anchor.bounds.midY, width: 0, height: 0)
            popover.permittedArrowDirections = []
        }
        top.present(sheet, animated: true)
        return true
    }
}
