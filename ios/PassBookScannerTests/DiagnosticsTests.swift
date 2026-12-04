import XCTest
@testable import PassBookScanner

final class CrashReportsTests: XCTestCase {
    private func tempQueue() -> (CrashQueue, URL) {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("crashq-\(UUID().uuidString).json")
        return (CrashQueue(url: url), url)
    }

    private func report(_ n: Int) -> CrashReport {
        CrashReducer.reduce(RawDiagnostic(kind: .crash, at: Date(timeIntervalSince1970: Double(n)), signal: n), fallbackVersion: "1.0", fallbackOS: "iOS 17.4")
    }

    func testReducerKeepsCodesAndStripsFreeText() {
        let raw = RawDiagnostic(kind: .crash, at: Date(timeIntervalSince1970: 100), exceptionType: 1, exceptionCode: 2, signal: 11,
                                terminationReason: "Namespace SPRINGBOARD, Code 0x8badf00d", label: "https://passbook.mobile/admin?token=abc",
                                appVersion: "1.2 (45)", os: "iPhone OS 17.4 (21E213)")
        let report = CrashReducer.reduce(raw, fallbackVersion: "9", fallbackOS: "x")
        XCTAssertEqual(report.kind, "crash")
        XCTAssertEqual(report.at, 100_000)
        XCTAssertEqual(report.appVersion, "1.2 _45_")
        XCTAssertEqual(report.os, "iPhone OS 17.4 _21E213_")
        XCTAssertTrue(report.detail.contains("signal 11"))
        XCTAssertTrue(report.detail.contains("ns SPRINGBOARD 0x8badf00d"))
        XCTAssertFalse(report.detail.contains("/"))
        XCTAssertFalse(report.detail.contains("?"))
        XCTAssertFalse(report.detail.contains("="))
        let pattern = "^[A-Za-z0-9_.:,#+\\- ]*$"
        for field in [report.detail, report.appVersion, report.os] {
            XCTAssertNotNil(field.range(of: pattern, options: .regularExpression))
        }
    }

    func testReducerDropsAnUnrecognisedTerminationReasonAndCapsLengths() {
        let raw = RawDiagnostic(kind: .hang, at: Date(), terminationReason: "crashed at /Users/jane/Documents/secret.pdf",
                                durationSeconds: 4.6, label: String(repeating: "z", count: 500))
        let report = CrashReducer.reduce(raw, fallbackVersion: String(repeating: "v", count: 50), fallbackOS: "iOS 17")
        XCTAssertEqual(report.kind, "hang")
        XCTAssertLessThanOrEqual(report.detail.count, 200)
        XCTAssertLessThanOrEqual(report.appVersion.count, 32)
        XCTAssertTrue(report.detail.hasPrefix("secs 5"))
        XCTAssertFalse(report.detail.contains("jane"))
    }

    func testSameDiagnosticGetsTheSameId() {
        XCTAssertEqual(report(5).id, report(5).id)
        XCTAssertNotEqual(report(5).id, report(6).id)
    }

    func testQueueIsBoundedAndPersistsAndAckClears() {
        let (queue, url) = tempQueue()
        defer { try? FileManager.default.removeItem(at: url) }
        for n in 1...25 { queue.add(report(n)) }
        XCTAssertEqual(queue.reports.count, CrashQueue.maxReports)
        XCTAssertEqual(queue.reports.first, report(6))
        XCTAssertEqual(CrashQueue(url: url).reports, queue.reports)
        queue.acknowledge(queue.reports.prefix(5).map(\.id))
        XCTAssertEqual(queue.reports.count, 15)
        XCTAssertEqual(CrashQueue(url: url).reports.count, 15)
        queue.add(report(6))
        XCTAssertEqual(queue.reports.count, 15, "an acknowledged report is not queued again")
        queue.acknowledge(queue.reports.map(\.id))
        XCTAssertTrue(CrashQueue(url: url).reports.isEmpty)
    }
}

@MainActor
final class DiagnosticsHandlerTests: XCTestCase {
    private func make() -> (DiagnosticsHandler, CrashQueue, RecordingEmitter, URL) {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("crashq-\(UUID().uuidString).json")
        let queue = CrashQueue(url: url)
        let emitter = RecordingEmitter()
        let handler = DiagnosticsHandler(queue: queue, appVersion: "1.0", os: "iOS 17.4")
        handler.attach(BridgeContext(emitter: emitter))
        return (handler, queue, emitter, url)
    }

    private func hello(_ router: BridgeRouter, features: [String]) {
        router.dispatch(["version": 2, "op": "hello", "versions": [1, 2], "features": features])
    }

    func testFeatureIsAdvertisedByTheAppFactory() {
        let emitter = RecordingEmitter()
        let kit = BridgeFactory.make(hardware: ScannerHardware(), state: BridgeState(), context: BridgeContext(emitter: emitter))
        XCTAssertTrue(kit.router.features.contains("crashReports"))
        XCTAssertFalse(kit.router.features.contains("lockTask"))
        XCTAssertEqual(kit.router.features.filter { $0 == "crashReports" }.count, 1)
    }

    func testSendsQueuedReportsAfterHelloOnlyWhenThePageListsTheFeature() async {
        let (handler, queue, emitter, url) = make()
        defer { try? FileManager.default.removeItem(at: url) }
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        router.register(handler)
        handler.record([RawDiagnostic(kind: .native, at: Date(), label: "cpu")])
        XCTAssertTrue(emitter.events.isEmpty)
        hello(router, features: ["scanAck"])
        await Task.yield()
        XCTAssertTrue(emitter.events.isEmpty)
        hello(router, features: ["crashReports"])
        await Task.yield()
        let event = emitter.events.last
        XCTAssertEqual(event?["event"] as? String, "crashReports")
        XCTAssertEqual((event?["reports"] as? [[String: Any]])?.count, 1)
        let ids = queue.reports.map(\.id)
        router.dispatch(["version": 2, "op": "crashReportsAck", "ids": ids])
        XCTAssertTrue(queue.reports.isEmpty)
    }

    func testTwoScenesOnOneQueueSendEachReportOnce() async {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("crashq-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        let queue = CrashQueue(url: url)
        var routers: [(BridgeRouter, RecordingEmitter)] = []
        var keep: [DiagnosticsHandler] = []
        for _ in 0..<2 {
            let emitter = RecordingEmitter()
            let handler = DiagnosticsHandler(queue: queue, appVersion: "1.0", os: "iOS 17.4")
            handler.attach(BridgeContext(emitter: emitter))
            let router = BridgeRouter(state: BridgeState(), emitter: emitter)
            router.register(handler)
            hello(router, features: ["crashReports"])
            routers.append((router, emitter))
            keep.append(handler)
        }
        keep[0].record([RawDiagnostic(kind: .native, at: Date(), label: "cpu")])
        await Task.yield()
        XCTAssertEqual(routers.map { $0.1.events.filter { $0["event"] as? String == "crashReports" }.count }.reduce(0, +), 1)
        keep[1].record([])
        await Task.yield()
        XCTAssertEqual(routers.map { $0.1.events.filter { $0["event"] as? String == "crashReports" }.count }.reduce(0, +), 1)
    }

    func testUnwritableQueueDoesNotCrashAndKeepsReportsInMemory() {
        let queue = CrashQueue(url: URL(fileURLWithPath: "/nonexistent-dir/q.json"))
        queue.add(CrashReport(id: "mx-1", kind: "native", at: 1, appVersion: "1", os: "iOS 17", detail: "cpu"))
        XCTAssertEqual(queue.reports.count, 1)
    }

    func testAckWithTooManyIdsIsIgnored() {
        let (handler, queue, emitter, url) = make()
        defer { try? FileManager.default.removeItem(at: url) }
        let router = BridgeRouter(state: BridgeState(), emitter: emitter)
        router.register(handler)
        handler.record([RawDiagnostic(kind: .native, at: Date(), label: "cpu")])
        hello(router, features: ["crashReports"])
        router.dispatch(["version": 2, "op": "crashReportsAck", "ids": (0..<21).map { "i\($0)" } + queue.reports.map(\.id)])
        XCTAssertEqual(queue.reports.count, 1)
    }

    func testWebContentTerminationQueuesAReportWithNoPageData() {
        let (handler, queue, _, url) = make()
        defer { try? FileManager.default.removeItem(at: url) }
        handler.webContentTerminated()
        XCTAssertEqual(queue.reports.first?.kind, "webContent")
        XCTAssertEqual(queue.reports.first?.detail, "wkterminated")
    }

    func testRepeatedTerminationsWithinAMinuteQueueOneReport() {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("crashq-\(UUID().uuidString).json")
        defer { try? FileManager.default.removeItem(at: url) }
        let queue = CrashQueue(url: url)
        var clock = Date(timeIntervalSince1970: 1000)
        let handler = DiagnosticsHandler(queue: queue, appVersion: "1.0", os: "iOS 17.4", now: { clock })
        handler.webContentTerminated()
        clock = clock.addingTimeInterval(DiagnosticsHandler.terminationWindow - 1)
        handler.webContentTerminated()
        XCTAssertEqual(queue.reports.count, 1)
        clock = clock.addingTimeInterval(1)
        handler.webContentTerminated()
        XCTAssertEqual(queue.reports.count, 2)
    }
}
