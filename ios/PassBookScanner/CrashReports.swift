import Foundation

/// One report in the contract's shape (`CrashReportSchema`): codes only, never a URL, path, stack or page content.
struct CrashReport: Equatable, Codable {
    let id: String
    let kind: String
    let at: Int64
    let appVersion: String
    let os: String
    let detail: String

    var json: [String: Any] {
        ["id": id, "kind": kind, "at": at, "appVersion": appVersion, "os": os, "detail": detail]
    }
}

/// What a diagnostic source reports before reduction. Numbers and a short termination reason only.
struct RawDiagnostic: Equatable {
    enum Kind: Equatable { case crash, hang, webContent, native }
    var kind: Kind
    var at: Date
    var exceptionType: Int?
    var exceptionCode: Int?
    var signal: Int?
    var terminationReason: String?
    var durationSeconds: Double?
    var label: String?
    var appVersion: String?
    var os: String?
}

/// Reduces a raw diagnostic to a report. Everything free-form is cut to the contract's code alphabet.
enum CrashReducer {
    static let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.:,#+- ")
    static let maxDetail = 200
    static let maxField = 32

    static func reduce(_ raw: RawDiagnostic, fallbackVersion: String, fallbackOS: String) -> CrashReport {
        var parts: [String] = []
        if let value = raw.exceptionType { parts.append("type \(value)") }
        if let value = raw.exceptionCode { parts.append("code \(value)") }
        if let value = raw.signal { parts.append("signal \(value)") }
        if let reason = terminationCode(raw.terminationReason) { parts.append(reason) }
        if let seconds = raw.durationSeconds { parts.append("secs \(Int(max(0, seconds).rounded()))") }
        if let label = raw.label { parts.append(label) }
        let kind: String
        switch raw.kind {
        case .crash: kind = "crash"
        case .hang: kind = "hang"
        case .webContent: kind = "webContent"
        case .native: kind = "native"
        }
        let ms = Int64(raw.at.timeIntervalSince1970 * 1000)
        let detail = clean(parts.joined(separator: " "), max: maxDetail)
        let version = clean(raw.appVersion ?? fallbackVersion, max: maxField)
        let os = clean(raw.os ?? fallbackOS, max: maxField)
        return CrashReport(id: stableID(kind: kind, at: ms, detail: detail), kind: kind, at: max(0, ms),
                           appVersion: version.isEmpty ? "1" : version, os: os.isEmpty ? "iOS" : os, detail: detail)
    }

    /// Keeps only `Namespace X, Code 0x...` style reasons, reduced to `ns X 0x...`; anything else is dropped.
    static func terminationCode(_ reason: String?) -> String? {
        guard let reason,
              let match = reason.range(of: #"^Namespace [A-Z_]{1,40}, Code (0x[0-9a-fA-F]{1,16}|[0-9]{1,10})$"#, options: .regularExpression)
        else { return nil }
        let text = String(reason[match])
        let words = text.replacingOccurrences(of: ",", with: "").split(separator: " ")
        return words.count == 4 ? "ns \(words[1]) \(words[3])" : nil
    }

    /// Characters outside the contract alphabet become `_`; length is cut.
    static func clean(_ text: String, max: Int) -> String {
        let mapped = String(text.unicodeScalars.map { allowed.contains($0) && $0.isASCII ? Character($0) : "_" })
        return String(mapped.prefix(max))
    }

    /// The same diagnostic gets the same id on every delivery and in every scene.
    static func stableID(kind: String, at: Int64, detail: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in "\(kind)|\(at)|\(detail)".utf8 { hash = (hash ^ UInt64(byte)) &* 0x100000001b3 }
        return "mx-" + String(hash, radix: 16)
    }
}

/// A bounded queue on disk. Oldest reports are dropped past the cap; acknowledged ids are remembered so a
/// payload MetricKit delivers again is not queued again.
final class CrashQueue {
    static let maxReports = 20
    static let maxAcked = 100

    private struct Stored: Codable {
        var reports: [CrashReport] = []
        var acked: [String] = []
    }

    private let url: URL
    private var stored: Stored

    init(url: URL) {
        self.url = url
        stored = Self.load(url)
    }

    private static func load(_ url: URL) -> Stored {
        guard FileManager.default.fileExists(atPath: url.path) else { return Stored() }
        do {
            return try JSONDecoder().decode(Stored.self, from: Data(contentsOf: url))
        } catch {
            Log.bridge.error("diagnostics.queue_read_failed")
            return Stored()
        }
    }

    /// One queue per app: every scene shares it, so a report is stored and acknowledged once.
    @MainActor static let shared = standard()

    /// Report ids already offered to a page, by the offering scene. Memory only.
    private var claims: [String: ObjectIdentifier] = [:]

    func unclaimed(for owner: ObjectIdentifier) -> [CrashReport] {
        let fresh = stored.reports.filter { claims[$0.id] == nil || claims[$0.id] == owner }
        for report in fresh { claims[report.id] = owner }
        return fresh
    }

    func release(_ owner: ObjectIdentifier) { claims = claims.filter { $0.value != owner } }

    static func standard() -> CrashQueue {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        do {
            try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        } catch {
            Log.bridge.error("diagnostics.queue_dir_failed")
        }
        return CrashQueue(url: base.appendingPathComponent("crash-reports.json"))
    }

    var reports: [CrashReport] { stored.reports }

    func add(_ report: CrashReport) {
        guard !stored.acked.contains(report.id), !stored.reports.contains(where: { $0.id == report.id }) else { return }
        stored.reports.append(report)
        if stored.reports.count > Self.maxReports { stored.reports.removeFirst(stored.reports.count - Self.maxReports) }
        save()
    }

    func acknowledge(_ ids: [String]) {
        let set = Set(ids)
        let removed = stored.reports.filter { set.contains($0.id) }.map(\.id)
        guard !removed.isEmpty else { return }
        stored.reports.removeAll { set.contains($0.id) }
        stored.acked.append(contentsOf: removed)
        if stored.acked.count > Self.maxAcked { stored.acked.removeFirst(stored.acked.count - Self.maxAcked) }
        save()
    }

    private func save() {
        do {
            try JSONEncoder().encode(stored).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } catch {
            Log.bridge.error("diagnostics.queue_write_failed")
        }
    }
}
