import Foundation
import MetricKit
import UIKit

/// Crash and hang reports. MetricKit delivers diagnostics (up to a day later); they are reduced to codes,
/// kept in a bounded on-disk queue and sent to the page once it lists `crashReports`. The page posts them
/// to the server and answers `crashReportsAck`. Nothing leaves the device from here.
@MainActor
final class DiagnosticsHandler: BridgeHandler {
    let ops: Set<String> = ["crashReportsAck"]
    let features: [String] = ["crashReports"]

    private let queue: CrashQueue
    private let fallbackVersion: String
    private let fallbackOS: String
    private var emitter: BridgeEmitter?
    private var pageListed = false
    private var lastTerminationReport: Date?
    private let now: () -> Date
    static let terminationWindow: TimeInterval = 60
    private static let hub = DiagnosticsHub()

    convenience init() {
        self.init(queue: CrashQueue.shared, subscribe: true)
    }

    init(queue: CrashQueue, subscribe: Bool = false,
         appVersion: String = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1",
         os: String = "iOS " + UIDevice.current.systemVersion,
         now: @escaping () -> Date = Date.init) {
        self.now = now
        self.queue = queue
        fallbackVersion = appVersion
        fallbackOS = os
        if subscribe { Self.hub.add(self) }
    }

    func attach(_ context: BridgeContext) { emitter = context.emitter }

    /// Reduces and queues diagnostics, then offers them to a page that is already listening.
    func record(_ raws: [RawDiagnostic]) {
        for raw in raws { queue.add(CrashReducer.reduce(raw, fallbackVersion: fallbackVersion, fallbackOS: fallbackOS)) }
        flush()
    }

    func helloReceived(_ message: BridgeMessage) {
        pageListed = (message.body["features"] as? [String])?.contains("crashReports") == true
    }

    /// After `ready` has gone out (the router finishes the whole hello first).
    func postHello(_ message: BridgeMessage) {
        guard pageListed else { return }
        Task { @MainActor [weak self] in self?.flush() }
    }

    func pageStarted() {
        pageListed = false
        queue.release(ObjectIdentifier(self))
    }

    /// The web content process ended: a report with no page data, at most one per `terminationWindow`.
    func webContentTerminated() {
        pageListed = false
        queue.release(ObjectIdentifier(self))
        let at = now()
        if let last = lastTerminationReport, at.timeIntervalSince(last) < Self.terminationWindow { return }
        lastTerminationReport = at
        record([RawDiagnostic(kind: .webContent, at: at, label: "wkterminated")])
    }

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {
        guard message.op == "crashReportsAck", let ids = message.body["ids"] as? [String], ids.count <= 20 else { return }
        queue.acknowledge(ids)
    }

    private func flush() {
        guard pageListed else { return }
        let reports = queue.unclaimed(for: ObjectIdentifier(self))
        guard !reports.isEmpty else { return }
        emitter?.emit(["event": "crashReports", "reports": reports.map(\.json)])
    }
}

/// One MetricKit subscriber for the app; every scene's handler hears it (the shared queue dedupes).
@MainActor
final class DiagnosticsHub {
    private let handlers = NSHashTable<DiagnosticsHandler>.weakObjects()
    private var source: MetricKitSource?

    func add(_ handler: DiagnosticsHandler) {
        handlers.add(handler)
        if source == nil {
            source = MetricKitSource { [weak self] raws in Task { @MainActor in self?.handlers.allObjects.first?.record(raws) } }
        }
    }
}

/// MetricKit's subscriber, reduced to `RawDiagnostic` on the callback thread. Only counts, codes and durations are read.
final class MetricKitSource: NSObject, MXMetricManagerSubscriber, @unchecked Sendable {
    private let deliver: @Sendable ([RawDiagnostic]) -> Void

    init(deliver: @escaping @Sendable ([RawDiagnostic]) -> Void) {
        self.deliver = deliver
        super.init()
        MXMetricManager.shared.add(self)
        let past = MXMetricManager.shared.pastDiagnosticPayloads
        if !past.isEmpty { didReceive(past) }
    }

    deinit { MXMetricManager.shared.remove(self) }

    func didReceive(_ payloads: [MXDiagnosticPayload]) {
        var raws: [RawDiagnostic] = []
        for payload in payloads {
            let at = payload.timeStampEnd
            for item in payload.crashDiagnostics ?? [] {
                raws.append(RawDiagnostic(kind: .crash, at: at, exceptionType: item.exceptionType?.intValue,
                                          exceptionCode: item.exceptionCode?.intValue, signal: item.signal?.intValue,
                                          terminationReason: item.terminationReason,
                                          appVersion: item.metaData.applicationBuildVersion, os: item.metaData.osVersion))
            }
            for item in payload.hangDiagnostics ?? [] {
                raws.append(RawDiagnostic(kind: .hang, at: at, durationSeconds: item.hangDuration.converted(to: .seconds).value,
                                          appVersion: item.metaData.applicationBuildVersion, os: item.metaData.osVersion))
            }
            for item in payload.cpuExceptionDiagnostics ?? [] {
                raws.append(RawDiagnostic(kind: .native, at: at, label: "cpu",
                                          appVersion: item.metaData.applicationBuildVersion, os: item.metaData.osVersion))
            }
            for item in payload.diskWriteExceptionDiagnostics ?? [] {
                raws.append(RawDiagnostic(kind: .native, at: at, label: "diskwrite",
                                          appVersion: item.metaData.applicationBuildVersion, os: item.metaData.osVersion))
            }
        }
        if !raws.isEmpty { deliver(raws) }
    }
}
