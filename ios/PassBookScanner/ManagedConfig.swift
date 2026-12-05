import CryptoKit
import Foundation

/// Managed app configuration (`com.apple.configuration.managed`): where this device's scanner starts and an
/// optional pairing link. A value that is not an https scanner link on the canonical host is dropped, so a
/// bad payload leaves the defaults in place.
struct ManagedConfig: Equatable {
    static let key = "com.apple.configuration.managed"
    static let appliedPairKey = "mobile.passbook.managed.pairApplied"

    /// `/scan…` on the canonical host.
    var startURL: URL?
    /// `/scan#pair=<code>` on the canonical host.
    var pairURL: URL?
    /// The MDM marks this a dedicated staff device: a paired Scanner or Operator asks for single app mode.
    var dedicated = false

    static func parse(_ values: [String: Any]?, debugOrigin: WebOrigin? = DebugStartURL.origin) -> ManagedConfig {
        func url(_ name: String) -> URL? {
            guard let raw = values?[name] as? String, raw.count <= 512, let parsed = URL(string: raw),
                  case .scanner(let target) = LinkRoute.resolve(parsed, debugOrigin: debugOrigin) else { return nil }
            return target
        }
        var config = ManagedConfig(startURL: url("startUrl"), pairURL: url("pairUrl"), dedicated: values?["dedicated"] as? Bool ?? false)
        if let pair = config.pairURL, !Self.hasPairCode(pair) { config.pairURL = nil }
        return config
    }

    static func hasPairCode(_ url: URL) -> Bool {
        guard let fragment = URLComponents(url: url, resolvingAgainstBaseURL: false)?.fragment else { return false }
        let value = fragment.split(separator: "&").first { $0.hasPrefix("pair=") }.map { $0.dropFirst(5) }
        return value.map { !$0.trimmingCharacters(in: .whitespaces).isEmpty } ?? false
    }

    /// What the settings say right now.
    static func current(_ defaults: UserDefaults = .standard) -> ManagedConfig {
        parse(defaults.dictionary(forKey: key))
    }

    /// The pairing link, once per distinct value: a hash is remembered, never the link (its code is a secret).
    func unappliedPair(_ defaults: UserDefaults = .standard) -> URL? {
        guard let pair = pairURL, defaults.string(forKey: Self.appliedPairKey) != Self.fingerprint(pair) else { return nil }
        return pair
    }

    func markPairApplied(_ defaults: UserDefaults = .standard) {
        guard let pair = pairURL else { return }
        defaults.set(Self.fingerprint(pair), forKey: Self.appliedPairKey)
    }

    static func fingerprint(_ url: URL) -> String {
        Data(SHA256.hash(data: Data(url.absoluteString.utf8))).base64URL
    }

    /// Where a launch loads: a link that opened the app, a new managed pairing link, the managed start URL, `/scan`.
    static func launchURL(link: URL?, config: ManagedConfig, defaults: UserDefaults = .standard,
                          fallback: URL) -> (url: URL, appliedPair: Bool) {
        if let link { return (link, false) }
        if let pair = config.unappliedPair(defaults) { return (pair, true) }
        return (config.startURL ?? fallback, false)
    }
}
