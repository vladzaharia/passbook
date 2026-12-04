import Foundation

/// What may be saved from the page: a pure policy, no WebKit types. Only the trusted origin starts a
/// download; the answer is the same for every way a download can start (action, response, blob, data).
enum DownloadPolicy {
    static let maxBytes: Int64 = 50 * 1024 * 1024
    static let maxNameLength = 100
    static let fallbackName = "download"
    /// The installable or runnable types Android renames to `.bin`.
    static let riskyExtensions: Set<String> = ["apk", "xapk", "apks", "exe", "bat", "cmd", "sh", "jar", "dex", "scr", "msi", "com"]

    enum Verdict: Equatable { case download, refuse, notADownload }

    /// The origin of the frame that started the navigation.
    struct Source: Equatable {
        var scheme: String?
        var host: String?
        var port: Int?
        var isTrusted: Bool { NavigationPolicy.isBridgeOrigin(scheme: scheme, host: host, port: port) }
    }

    /// A navigation action: `startedAsDownload` is WebKit's `shouldPerformDownload` (an `a[download]`, say).
    static func admit(url: URL?, source: Source, startedAsDownload: Bool) -> Verdict {
        // A blob link is saved only when the page asked for a download (`a[download]`).
        guard let url, let scheme = url.scheme?.lowercased() else { return startedAsDownload ? .refuse : .notADownload }
        switch scheme {
        case "blob":
            guard source.isTrusted else { return .refuse }
            guard startedAsDownload else { return .notADownload }
            let inner = URL(string: String(url.absoluteString.dropFirst("blob:".count)))
            return NavigationPolicy.isBridgeURL(inner) ? .download : .refuse
        case "data":
            guard startedAsDownload, source.isTrusted, dataURLFits(url) else { return .refuse }
            return .download
        case "https":
            guard startedAsDownload else { return .notADownload }
            return source.isTrusted && NavigationPolicy.isBridgeURL(url) ? .download : .refuse
        default:
            return startedAsDownload ? .refuse : .notADownload
        }
    }

    /// A main-frame or frame response: a download only when it is an attachment or the web view cannot show it.
    static func admit(response url: URL?, source: Source, contentDisposition: String?, canShow: Bool,
                      expectedLength: Int64) -> Verdict {
        guard isAttachment(contentDisposition) || !canShow else { return .notADownload }
        guard source.isTrusted, NavigationPolicy.isBridgeURL(url) else { return .refuse }
        return exceedsCap(expectedLength) ? .refuse : .download
    }

    static func isAttachment(_ header: String?) -> Bool {
        header?.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("attachment") == true
    }

    /// A negative length means unknown; the running size is checked while it downloads.
    static func exceedsCap(_ length: Int64) -> Bool { length > maxBytes }

    private static func dataURLFits(_ url: URL) -> Bool {
        Int64(url.absoluteString.utf8.count) <= maxBytes / 3 * 4 + 1024
    }

    /// A safe single path component: no separators, control or direction characters, no leading dot, at most
    /// `maxNameLength` characters with the extension kept.
    static func sanitizedName(_ suggested: String?) -> String {
        let banned = CharacterSet(charactersIn: "/\\:*?\"<>|\u{0}")
            .union(.controlCharacters)
            .union(CharacterSet(charactersIn: "\u{200B}\u{200C}\u{200D}\u{200E}\u{200F}\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}\u{FEFF}"))
        var name = String((suggested ?? "").unicodeScalars.filter { !banned.contains($0) })
        name = name.trimmingCharacters(in: .whitespaces)
        while name.hasPrefix(".") { name.removeFirst() }
        guard !name.isEmpty else { return fallbackName }
        let risky = (name as NSString).pathExtension
        if riskyExtensions.contains(risky.lowercased()) { name = String(name.dropLast(risky.count)) + "bin" }
        guard name.count > maxNameLength else { return name }
        let ext = (name as NSString).pathExtension
        guard !ext.isEmpty, ext.count <= 10 else { return String(name.prefix(maxNameLength)) }
        let stem = String(name.dropLast(ext.count + 1).prefix(maxNameLength - ext.count - 1))
        return stem.isEmpty ? fallbackName + "." + ext : stem + "." + ext
    }
}

import WebKit

extension DownloadPolicy.Source {
    @MainActor init(_ origin: WKSecurityOrigin) {
        self.init(scheme: origin.protocol, host: origin.host, port: origin.port)
    }

    init(url: URL?) { self.init(scheme: url?.scheme, host: url?.host, port: url?.port) }
}
