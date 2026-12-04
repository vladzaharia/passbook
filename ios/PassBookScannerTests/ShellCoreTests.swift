import AVFoundation
import XCTest
@testable import PassBookScanner

final class ShellNavigationTests: XCTestCase {
    private let local = WebOrigin(url: URL(string: "http://localhost:5391")!)

    private func main(_ url: String, debug: WebOrigin? = nil) -> NavigationPolicy.Decision {
        NavigationPolicy.decide(url: URL(string: url), isMainFrame: true, debugOrigin: debug)
    }

    func testPassBookHostsAndSubdomainsStayInApp() {
        XCTAssertEqual(main("https://passbook.mobile/scan"), .allow)
        XCTAssertEqual(main("https://app.passbook.mobile/x"), .allow)
        XCTAssertEqual(main("https://wallet.plrs.im/scan"), .allow)
        XCTAssertEqual(main("https://passbook.mobile:443/scan"), .allow)
    }

    func testLookAlikesUserinfoPortsAndSchemesLeaveTheApp() {
        XCTAssertEqual(main("https://passbook.mobile.evil.example/"), .openExternally)
        XCTAssertEqual(main("https://evilpassbook.mobile/"), .openExternally)
        XCTAssertEqual(main("https://wallet.plrs.im.evil.example/"), .openExternally)
        XCTAssertEqual(main("https://passbook.mobile@evil.example/"), .openExternally)
        XCTAssertEqual(main("https://passbook.mobile:pw@passbook.mobile/"), .openExternally)
        XCTAssertEqual(main("https://passbook.mobile:8443/scan"), .openExternally)
        XCTAssertEqual(main("https://wallet.plrs.im:8443/scan"), .openExternally)
        XCTAssertEqual(main("http://passbook.mobile/scan"), .cancel)
        XCTAssertEqual(main("http://wallet.plrs.im/scan"), .cancel)
        XCTAssertEqual(main("https://example.com/"), .openExternally)
    }

    func testNewWindowsLoadInPlaceOnlyForAppHosts() {
        func win(_ url: String, tap: Bool = true) -> NavigationPolicy.Decision {
            NavigationPolicy.decideNewWindow(url: URL(string: url), isLinkTap: tap, debugOrigin: nil)
        }
        XCTAssertEqual(win("https://passbook.mobile/export"), .allow)
        XCTAssertEqual(win("https://passbook.mobile/export", tap: false), .allow)
        XCTAssertEqual(win("https://wallet.plrs.im/x"), .allow)
        XCTAssertEqual(win("https://example.com/"), .openExternally)
        XCTAssertEqual(win("https://example.com/", tap: false), .cancel)
        XCTAssertEqual(win("https://passbook.mobile.evil.example/"), .openExternally)
        XCTAssertEqual(win("http://passbook.mobile/"), .cancel)
        XCTAssertEqual(win("javascript:alert(1)"), .cancel)
    }

    func testBridgeAnswersOnlyTheCanonicalHost() {
        func ok(_ url: String) -> Bool { NavigationPolicy.isBridgeURL(URL(string: url)) }
        XCTAssertTrue(ok("https://passbook.mobile/scan"))
        XCTAssertFalse(ok("https://wallet.plrs.im/scan"))
        XCTAssertFalse(ok("https://app.passbook.mobile/scan"))
        XCTAssertFalse(ok("http://passbook.mobile/scan"))
        XCTAssertFalse(ok("https://passbook.mobile.evil.example/"))
        XCTAssertFalse(ok("https://evilpassbook.mobile/"))
        XCTAssertFalse(ok("https://u@passbook.mobile/"))
        XCTAssertFalse(ok("https://passbook.mobile:8443/"))
        XCTAssertFalse(ok("http://localhost:5391/scan"))
        XCTAssertTrue(NavigationPolicy.isBridgeOrigin(scheme: "https", host: "passbook.mobile", port: 0, debugOrigin: nil))
        XCTAssertFalse(NavigationPolicy.isBridgeOrigin(scheme: "https", host: "wallet.plrs.im", port: 0, debugOrigin: nil))
        XCTAssertTrue(NavigationPolicy.isScanPath("/scan"))
        XCTAssertTrue(NavigationPolicy.isScanPath("/scan/pair"))
        XCTAssertFalse(NavigationPolicy.isScanPath("/scanner"))
        XCTAssertFalse(NavigationPolicy.isScanPath("/admin"))
        XCTAssertFalse(NavigationPolicy.isScanPath(nil))
    }

    func testScannerPageAndBridgeMessageNeedTheScanPath() {
        func page(_ url: String) -> Bool { NavigationPolicy.isScannerPage(URL(string: url)) }
        XCTAssertTrue(page("https://passbook.mobile/scan"))
        XCTAssertTrue(page("https://passbook.mobile/scan/pair"))
        XCTAssertFalse(page("https://passbook.mobile/admin/scanning"))
        XCTAssertFalse(page("https://passbook.mobile/login"))
        XCTAssertFalse(page("https://wallet.plrs.im/scan"))
        func accepts(name: String = "passbookNative", main: Bool = true, url: String? = "https://passbook.mobile/scan") -> Bool {
            let page = url.flatMap(URL.init(string:))
            let origin = page.flatMap { URL(string: "\($0.scheme ?? "")://\($0.host ?? "")") }
            return NavigationPolicy.acceptsBridgeMessage(name: name, isMainFrame: main, pageURL: page, frameOrigin: origin, debugOrigin: nil)
        }
        XCTAssertFalse(NavigationPolicy.acceptsBridgeMessage(name: "passbookNative", isMainFrame: true,
                                                             pageURL: URL(string: "https://passbook.mobile/scan"), debugOrigin: nil))
        XCTAssertTrue(accepts())
        XCTAssertTrue(accepts(url: "https://passbook.mobile/admin/scanning"))
        XCTAssertFalse(accepts(name: "other"))
        XCTAssertFalse(accepts(main: false))
        XCTAssertFalse(accepts(url: "https://wallet.plrs.im/scan"))
        XCTAssertFalse(accepts(url: nil))
    }

    func testTrustIsPerOp() {
        func trusts(_ url: String, _ name: String?) -> Bool {
            NavigationPolicy.trustsPage(URL(string: url), name: name, debugOrigin: nil)
        }
        let admin = "https://passbook.mobile/admin/scanning"
        for name in NavigationPolicy.anyPageNames {
            XCTAssertTrue(trusts(admin, name), name)
            XCTAssertTrue(trusts("https://passbook.mobile/scan", name), name)
            XCTAssertFalse(trusts("https://wallet.plrs.im/admin", name), name)
            XCTAssertFalse(trusts("https://evil.example/admin", name), name)
        }
        for name in ["start", "stop", "nfcRead", "tagRead", "tagSession", "tagCommand", "tagWrite", "apdu", "haptic", "customerStatus", "capabilities", "scan", nil] {
            XCTAssertFalse(trusts(admin, name), name ?? "nil")
            XCTAssertFalse(trusts("https://passbook.mobile/scanner", name), name ?? "nil")
            XCTAssertTrue(trusts("https://passbook.mobile/scan/pair", name), name ?? "nil")
        }
        XCTAssertEqual(NavigationPolicy.anyPageNames, ["hello", "ready", "signIn", "openSettings", "openWindow", "download", "print", "signInEnded", "shellResult"])
    }

    @MainActor func testLegacyPurgeRunsOnce() {
        let suite = UserDefaults(suiteName: "ShellCoreTests.purge")!
        suite.removePersistentDomain(forName: "ShellCoreTests.purge")
        var calls = 0
        var pending: (() -> Void)?
        ScannerDataStore.purgeLegacyOnce(defaults: suite) { done in calls += 1; pending = done }
        XCTAssertFalse(suite.bool(forKey: ScannerDataStore.legacyPurgedKey), "flag waits for the purge to finish")
        pending?()
        XCTAssertTrue(suite.bool(forKey: ScannerDataStore.legacyPurgedKey))
        ScannerDataStore.purgeLegacyOnce(defaults: suite) { _ in calls += 1 }
        XCTAssertEqual(calls, 1)
        suite.removePersistentDomain(forName: "ShellCoreTests.purge")
    }

    func testDebugOriginIsExactlyOneOrigin() {
        XCTAssertEqual(main("http://localhost:5391/scan", debug: local), .allow)
        XCTAssertEqual(main("http://localhost:5392/scan", debug: local), .openExternally)
        XCTAssertEqual(main("http://localhost/scan", debug: local), .openExternally)
        XCTAssertEqual(main("http://localhost:5391/scan"), .openExternally)
        XCTAssertEqual(main("http://u@localhost:5391/scan", debug: local), .openExternally)
        XCTAssertTrue(NavigationPolicy.isBridgeOrigin(scheme: "http", host: "localhost", port: 5391, debugOrigin: local))
        XCTAssertFalse(NavigationPolicy.isBridgeOrigin(scheme: "http", host: "localhost", port: 80, debugOrigin: local))
        XCTAssertFalse(NavigationPolicy.isBridgeOrigin(scheme: "http", host: "localhost", port: 5391, debugOrigin: nil))
    }

    func testResponseStatuses() {
        for code in [200, 204, 299] { XCTAssertFalse(ResponsePolicy.isFailure(statusCode: code)) }
        for code in [301, 401, 404, 421, 500, 503] { XCTAssertTrue(ResponsePolicy.isFailure(statusCode: code)) }
    }
}

final class DebugStartURLTests: XCTestCase {
    func testArgumentsAndEnvironment() {
        let key = DebugStartURL.key
        XCTAssertEqual(DebugStartURL.resolve(arguments: ["app", "-\(key)", "http://localhost:5391"], environment: [:], enabled: true)?.absoluteString, "http://localhost:5391")
        XCTAssertEqual(DebugStartURL.resolve(arguments: ["\(key)=http://127.0.0.1:8787"], environment: [:], enabled: true)?.absoluteString, "http://127.0.0.1:8787")
        XCTAssertEqual(DebugStartURL.resolve(arguments: [], environment: [key: "https://localhost:8443"], enabled: true)?.absoluteString, "https://localhost:8443")
        XCTAssertEqual(DebugStartURL.resolve(arguments: ["-\(key)", "http://localhost:1"], environment: [key: "http://localhost:2"], enabled: true)?.port, 1)
    }

    func testOnlyLocalHostsAreAccepted() {
        for raw in ["https://passbook.mobile", "http://example.com", "http://localhost.evil.example", "http://u@localhost:1", "ftp://localhost", "nonsense"] {
            XCTAssertNil(DebugStartURL.resolve(arguments: [], environment: [DebugStartURL.key: raw], enabled: true), raw)
        }
    }

    func testReleasePathIgnoresIt() {
        XCTAssertNil(DebugStartURL.resolve(arguments: ["-\(DebugStartURL.key)", "http://localhost:5391"],
                                           environment: [DebugStartURL.key: "http://localhost:5391"], enabled: false))
        #if DEBUG
        XCTAssertTrue(DebugStartURL.isCompiledIn)
        #else
        XCTAssertFalse(DebugStartURL.isCompiledIn)
        XCTAssertNil(DebugStartURL.current)
        XCTAssertNil(DebugStartURL.origin)
        #endif
    }

    func testStartURLDefaultsToScan() {
        XCTAssertEqual(DebugStartURL.startURL(from: URL(string: "http://localhost:5391")!).absoluteString, "http://localhost:5391/scan")
        XCTAssertEqual(DebugStartURL.startURL(from: URL(string: "http://localhost:5391/")!).path, "/scan")
        XCTAssertEqual(DebugStartURL.startURL(from: URL(string: "http://localhost:5391/scan?visual=1")!).absoluteString, "http://localhost:5391/scan?visual=1")
    }
}

final class NativeUserAgentTests: XCTestCase {
    func testExactMarker() {
        XCTAssertEqual(NativeUserAgent.applicationName(version: "1.0"), "PassBookStaff/1.0 (ios)")
        XCTAssertEqual(NativeUserAgent.applicationName(version: nil), "PassBookStaff/0 (ios)")
        XCTAssertEqual(NativeUserAgent.applicationName(version: "bad version"), "PassBookStaff/0 (ios)")
    }

    func testMatchesTheServerPattern() throws {
        let re = try NSRegularExpression(pattern: #"\bPassBookStaff/([0-9A-Za-z][0-9A-Za-z.+-]{0,31}) \((ios|android)\)"#)
        let ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 \(NativeUserAgent.applicationName(version: "1.2.3"))"
        let m = try XCTUnwrap(re.firstMatch(in: ua, range: NSRange(ua.startIndex..., in: ua)))
        XCTAssertEqual(String(ua[Range(m.range(at: 1), in: ua)!]), "1.2.3")
        XCTAssertEqual(String(ua[Range(m.range(at: 2), in: ua)!]), "ios")
    }
}

final class ScannerAudioTests: XCTestCase {
    private final class Fake: AudioSessionControlling, @unchecked Sendable {
        var calls: [String] = []
        func setCategory(_ category: AVAudioSession.Category, options: AVAudioSession.CategoryOptions) throws {
            calls.append("category:\(category.rawValue):\(options.rawValue)")
        }
        func setActive(_ active: Bool, options: AVAudioSession.SetActiveOptions) throws {
            calls.append("active:\(active):\(options.rawValue)")
        }
    }

    func testPlaybackWithoutMixingThenActive() {
        let fake = Fake()
        ScannerAudio(session: fake).activate()
        XCTAssertEqual(fake.calls, ["category:\(AVAudioSession.Category.playback.rawValue):0", "active:true:0"])
    }

    func testDeactivateNotifiesOthers() {
        let fake = Fake()
        ScannerAudio(session: fake).deactivate()
        XCTAssertEqual(fake.calls, ["active:false:\(AVAudioSession.SetActiveOptions.notifyOthersOnDeactivation.rawValue)"])
    }

    func testAudioEventDecisions() {
        XCTAssertFalse(AudioEvent.interruptionBegan.shouldReactivate)
        XCTAssertTrue(AudioEvent.interruptionEnded(shouldResume: true).shouldReactivate)
        XCTAssertFalse(AudioEvent.interruptionEnded(shouldResume: false).shouldReactivate)
        XCTAssertTrue(AudioEvent.routeChange(.oldDeviceUnavailable).shouldReactivate)
        XCTAssertTrue(AudioEvent.routeChange(.categoryChange).shouldReactivate)
        XCTAssertFalse(AudioEvent.routeChange(.wakeFromSleep).shouldReactivate)
    }

    func testHttpsUpgrade() {
        XCTAssertEqual(NavigationPolicy.httpsUpgrade(of: URL(string: "http://passbook.mobile/scan?a=1"))?.absoluteString, "https://passbook.mobile/scan?a=1")
        XCTAssertEqual(NavigationPolicy.httpsUpgrade(of: URL(string: "http://wallet.plrs.im:80/x"))?.absoluteString, "https://wallet.plrs.im/x")
        XCTAssertNil(NavigationPolicy.httpsUpgrade(of: URL(string: "http://example.com/")))
        XCTAssertNil(NavigationPolicy.httpsUpgrade(of: URL(string: "http://passbook.mobile:8080/")))
        XCTAssertNil(NavigationPolicy.httpsUpgrade(of: URL(string: "https://passbook.mobile/")))
        XCTAssertNil(NavigationPolicy.httpsUpgrade(of: nil))
    }
}
