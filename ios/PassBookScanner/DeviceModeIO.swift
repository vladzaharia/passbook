import Foundation
import WebKit

/// The locked identity, in the app's own defaults (removed with the app, so a reinstall is a recovery).
final class DeviceModeStore: DeviceModeStoring {
    static let key = "mobile.passbook.deviceMode.identity"
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    var identity: LockedIdentity? {
        get { defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(LockedIdentity.self, from: $0) } }
        set {
            if let newValue, let data = try? JSONEncoder().encode(newValue) { defaults.set(data, forKey: Self.key) }
            else { defaults.removeObject(forKey: Self.key) }
        }
    }
}

/// Refuses every redirect: the 3xx itself is the answer, and it is `failed`.
private final class NoRedirect: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

/// `GET /api/v1/scan/device/type` on the app origin only, with the device cookie from the app's own web data
/// store. No redirect, no cache, no shared cookie jar, no `x-scan-type`. Trust is the system's (ATS on, no
/// exceptions). Anything but the exact 200 or 401 shape is `failed`.
@MainActor
struct URLModeReader: ModeReading {
    static let path = "/api/v1/scan/device/type"
    static let cookieName = "__Host-wallet_scan"

    let origin: () -> URL
    let cookies: () async -> [HTTPCookie]
    var send: (URLRequest) async -> (status: Int, redirected: Bool, contentType: String?, body: Data)? = { await Self.live($0) }

    func read() async -> ModeRead {
        let base = origin()
        guard let host = base.host, let url = URL(string: Self.path, relativeTo: base)?.absoluteURL else { return .failed(.readFailed) }
        guard let token = await cookies().first(where: { Self.isDeviceCookie($0, host: host) }) else { return .failed(.noCredential) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 15)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("\(Self.cookieName)=\(token.value)", forHTTPHeaderField: "Cookie")
        request.setValue("application/json, application/problem+json", forHTTPHeaderField: "Accept")
        guard let answer = await send(request) else { return .failed(.readFailed) }
        return ModeResponseParser.parse(status: answer.status, redirected: answer.redirected,
                                        contentType: answer.contentType, body: answer.body)
    }

    static func isDeviceCookie(_ cookie: HTTPCookie, host: String) -> Bool {
        cookie.name == cookieName && cookie.domain.lowercased() == host.lowercased() && !cookie.value.isEmpty
            && (cookie.expiresDate.map { $0 > Date() } ?? true)
    }

    static func live(_ request: URLRequest) async -> (status: Int, redirected: Bool, contentType: String?, body: Data)? {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        let session = URLSession(configuration: configuration, delegate: NoRedirect(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        guard let (data, response) = try? await session.data(for: request), let http = response as? HTTPURLResponse else { return nil }
        // A refused redirect arrives as the 3xx itself; either way the original URL is not the answer.
        let redirected = (300..<400).contains(http.statusCode) || http.url != request.url
        return (http.statusCode, redirected, http.value(forHTTPHeaderField: "Content-Type"), data)
    }
}
