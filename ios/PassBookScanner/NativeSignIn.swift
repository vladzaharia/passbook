import CryptoKit
import Foundation
import Security

/// The values one sign-in flow holds (design §2.2). The verifier and binding value stay in the app: the
/// verifier travels only in the exchange body, the binding value only as the WebView's cookie.
struct SignInSecrets: Equatable {
    /// V: 32 random bytes, base64url. Travels only in the exchange body.
    let verifier: String
    /// C: base64url(SHA-256(V as text)).
    let challenge: String
    /// S: 16 random bytes, base64url. Checked once on the return link.
    let state: String
    /// B: 32 random bytes, base64url. Set as the `__Host-wallet_native` cookie before the flow starts.
    let binding: String
    /// base64url(SHA-256(B as text)), sent to `start` so the server can tie the exchange to the cookie.
    let bindHash: String

    static func generate(random: (Int) -> Data = SignInSecrets.secureRandom) -> SignInSecrets {
        let verifier = random(32).base64URL
        let binding = random(32).base64URL
        return SignInSecrets(verifier: verifier, challenge: Self.digest(verifier), state: random(16).base64URL,
                             binding: binding, bindHash: Self.digest(binding))
    }

    static func secureRandom(_ count: Int) -> Data {
        var bytes = [UInt8](repeating: 0, count: count)
        let status = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        precondition(status == errSecSuccess, "no secure random bytes")
        return Data(bytes)
    }

    static func digest(_ text: String) -> String { Data(SHA256.hash(data: Data(text.utf8))).base64URL }
}

extension Data {
    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

/// What the page asked for with `signIn`, validated like the server's `AppPath` (`native-shell.ts`).
struct SignInRequest: Equatable {
    let id: String
    let next: String
    let stepUp: Bool
    let promptLogin: Bool

    static func parse(_ body: [String: Any]) -> SignInRequest? {
        guard let id = body["id"] as? String, (1...100).contains(id.count),
              let next = body["next"] as? String, isAppPath(next) else { return nil }
        var stepUp = false
        if let raw = body["stepUp"] { guard strictBool(raw) == true else { return nil }; stepUp = true }
        var promptLogin = false
        if let raw = body["prompt"] { guard raw as? String == "login" else { return nil }; promptLogin = true }
        return SignInRequest(id: id, next: next, stepUp: stepUp, promptLogin: promptLogin)
    }

    /// A JSON boolean only: `1` and `0` also bridge to `Bool`, and the contract says boolean.
    static func strictBool(_ raw: Any) -> Bool? {
        guard CFGetTypeID(raw as AnyObject) == CFBooleanGetTypeID() else { return nil }
        return (raw as? NSNumber)?.boolValue
    }

    /// An in-app path: no scheme or host, no backslash, space or control byte, no dot segment, never `/auth`.
    static func isAppPath(_ path: String) -> Bool {
        guard path.count <= 512, path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\"),
              !path.unicodeScalars.contains(where: { $0.value <= 0x20 || $0.value == 0x7f }) else { return false }
        let raw = path.split(omittingEmptySubsequences: false, whereSeparator: { $0 == "?" || $0 == "#" }).first ?? ""
        let dots: Set<String> = [".", "..", "%2e", "%2e%2e", ".%2e", "%2e."]
        if raw.split(separator: "/", omittingEmptySubsequences: false).contains(where: { dots.contains($0.lowercased()) }) {
            return false
        }
        return !(raw == "/auth" || raw.hasPrefix("/auth/"))
    }
}

/// The two URLs a flow builds and the one it accepts back.
struct SignInEndpoints {
    /// Scheme, host and port the flow talks to: the web view's own origin, never page input.
    let origin: URL

    static let returnPath = "/auth/native/return"
    static let exchangePath = "/auth/native/exchange"

    static let canonical = SignInEndpoints(origin: URL(string: "https://\(NavigationPolicy.trustedHost)")!)

    /// The web view's trusted origin: the debug origin in a DEBUG build that has one, else production.
    static func active(debugOrigin: WebOrigin? = DebugStartURL.origin) -> SignInEndpoints {
        guard let debugOrigin else { return canonical }
        let host = debugOrigin.host.contains(":") ? "[\(debugOrigin.host)]" : debugOrigin.host
        let port = debugOrigin.port.map { ":\($0)" } ?? ""
        guard let origin = URL(string: "\(debugOrigin.scheme)://\(host)\(port)") else { return canonical }
        return SignInEndpoints(origin: origin)
    }

    var host: String { origin.host ?? NavigationPolicy.trustedHost }

    func startURL(_ request: SignInRequest, secrets: SignInSecrets) -> URL {
        var parts = URLComponents(url: origin, resolvingAgainstBaseURL: false)!
        parts.path = "/auth/native/start"
        var items = [
            URLQueryItem(name: "challenge", value: secrets.challenge),
            URLQueryItem(name: "state", value: secrets.state),
            URLQueryItem(name: "platform", value: "ios"),
            URLQueryItem(name: "bind", value: secrets.bindHash),
            URLQueryItem(name: "next", value: request.next),
        ]
        if request.stepUp { items.append(URLQueryItem(name: "step_up", value: "1")) }
        if request.promptLogin { items.append(URLQueryItem(name: "prompt", value: "login")) }
        parts.percentEncodedQuery = items.map { "\($0.name)=\(Self.encode($0.value ?? ""))" }.joined(separator: "&")
        return parts.url!
    }

    enum Return: Equatable {
        /// The handoff code, held only until the exchange request is built.
        case code(String)
        case stateMismatch
        case unverified
    }

    /// The handoff link the session ended on: our origin, exactly the return path, `state` as sent.
    func parseReturn(_ url: URL, state: String) -> Return {
        guard let expected = WebOrigin(url: origin), let actual = WebOrigin(url: url),
              actual.scheme == expected.scheme, actual.host == expected.host,
              Self.effectivePort(actual) == Self.effectivePort(expected),
              url.user == nil, url.password == nil,
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              // `URL.path` drops a trailing slash; the raw path does not.
              parts.percentEncodedPath == Self.returnPath, let items = parts.queryItems else { return .unverified }
        let values = Dictionary(items.compactMap { item in item.value.map { (item.name, $0) } }) { first, _ in first }
        guard values["state"] == state else { return .stateMismatch }
        guard let code = values["code"], code.count == 43,
              code.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") })
        else { return .unverified }
        return .code(code)
    }

    /// `POST /auth/native/exchange` as a form: the body carries the code and verifier, no other header than the type.
    func exchangeRequest(code: String, verifier: String) -> URLRequest {
        var request = URLRequest(url: origin.appendingPathComponent("auth/native/exchange"))
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("code=\(code)&verifier=\(verifier)".utf8)
        return request
    }

    private static func effectivePort(_ origin: WebOrigin) -> Int { origin.port ?? (origin.scheme == "https" ? 443 : 80) }

    private static func encode(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? ""
    }
}

/// `/auth/oidc/start` in a main-frame link the person tapped, mapped to a native flow (design §2.2).
enum OidcStartLink {
    static func request(for url: URL?) -> SignInRequest? {
        guard let url, NavigationPolicy.isBridgeURL(url), url.path == "/auth/oidc/start" else { return nil }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        let next = value("next").flatMap { SignInRequest.isAppPath($0) ? $0 : nil } ?? "/scan"
        let fresh = value("max_age") == "0"
        return SignInRequest(id: "link", next: next, stepUp: fresh, promptLogin: value("prompt") == "login")
    }
}
