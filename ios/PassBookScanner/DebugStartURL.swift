import Foundation

/// A scheme, host and port: the unit the navigation policy and the bridge compare.
struct WebOrigin: Equatable {
    let scheme: String
    let host: String
    let port: Int?

    init?(url: URL) {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return nil }
        self.scheme = scheme
        self.host = host
        port = url.port
    }

    func matches(_ url: URL) -> Bool {
        guard let other = WebOrigin(url: url), url.user == nil, url.password == nil else { return false }
        return other == self
    }
}

/// `PASSBOOK_DEBUG_START_URL`: one local origin for simulator work. The resolver is pure; only `current`
/// reads the process, and only in DEBUG builds, so a release build never has an extra origin.
enum DebugStartURL {
    static let key = "PASSBOOK_DEBUG_START_URL"
    static let localHosts: Set<String> = ["localhost", "127.0.0.1", "::1"]

    /// Launch argument (`-KEY value` or `KEY=value`) first, then the environment.
    static func resolve(arguments: [String], environment: [String: String], enabled: Bool) -> URL? {
        guard enabled else { return nil }
        var raw = environment[key]
        if let index = arguments.firstIndex(of: "-\(key)"), arguments.indices.contains(index + 1) {
            raw = arguments[index + 1]
        } else if let pair = arguments.first(where: { $0.hasPrefix("\(key)=") }) {
            raw = String(pair.dropFirst(key.count + 1))
        }
        guard let raw, let url = URL(string: raw), let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              let host = url.host?.lowercased(), localHosts.contains(host),
              url.user == nil, url.password == nil else { return nil }
        return url
    }

    static var isCompiledIn: Bool {
        #if DEBUG
        true
        #else
        false
        #endif
    }

    static let current: URL? = resolve(arguments: ProcessInfo.processInfo.arguments,
                                       environment: ProcessInfo.processInfo.environment,
                                       enabled: isCompiledIn)

    static var origin: WebOrigin? { current.flatMap(WebOrigin.init(url:)) }

    /// The page to load: the given URL, `/scan` when it has no path.
    static func startURL(from url: URL) -> URL {
        guard url.path.isEmpty || url.path == "/" else { return url }
        return url.appendingPathComponent("scan")
    }
}
