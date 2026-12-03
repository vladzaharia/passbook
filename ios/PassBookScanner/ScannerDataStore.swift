import Foundation
import WebKit

/// The scanner's and the customer display's web data: its own store, kept out of iCloud and device backups.
enum ScannerDataStore {
    static let identifier = UUID(uuidString: "5C4A9E3B-7D21-4F6A-9B58-2E0D1A7C3F64")!
    static let legacyPurgedKey = "scannerDataStore.legacyPurged"

    static func excludeFromBackup() {
        guard var dir = FileManager.default.urls(for: .libraryDirectory, in: .userDomainMask).first?
            .appendingPathComponent("WebKit", isDirectory: true) else { return }
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            try dir.setResourceValues(values)
        } catch { Log.bridge.error("webdata.backupExclude") }
    }

    /// Once: older builds kept web data (and the session cookie, which lives outside Library/WebKit) in the default store.
    @MainActor
    static func purgeLegacyOnce(defaults: UserDefaults = .standard, remove: @MainActor (@escaping () -> Void) -> Void = removeLegacyData) {
        guard !defaults.bool(forKey: legacyPurgedKey) else { return }
        remove { defaults.set(true, forKey: legacyPurgedKey) }
    }

    @MainActor private static func removeLegacyData(_ done: @escaping () -> Void) {
        WKWebsiteDataStore.default().removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                                                modifiedSince: .distantPast, completionHandler: done)
    }
}
