import Foundation

/// NR-S1 spike: the session log the owner pastes back. Pure; the clock is injected.
final class SpikeLog {
    enum Kind: String { case info = "INFO", tx = "TX", rx = "RX", result = "RESULT", error = "ERROR", gate = "GATE" }

    struct Entry: Equatable {
        let at: Date
        let kind: Kind
        let text: String
    }

    private(set) var entries: [Entry] = []
    private let now: () -> Date
    var onChange: (() -> Void)?

    init(now: @escaping () -> Date = Date.init) { self.now = now }

    func add(_ kind: Kind, _ text: String) {
        entries.append(Entry(at: now(), kind: kind, text: text))
        onChange?()
    }

    /// `gate` is `G1` to `G9`; `verdict` is a short, plain sentence ("PASS", "FAIL: accepted unencrypted").
    func gate(_ gate: String, _ verdict: String) { add(.gate, "\(gate) \(verdict)") }

    func clear() {
        entries.removeAll()
        onChange?()
    }

    static func hex(_ data: Data) -> String {
        data.map { String(format: "%02X", $0) }.joined(separator: " ")
    }

    static func bytes(fromHex text: String) -> Data? {
        let digits = text.filter { !$0.isWhitespace }
        guard digits.count % 2 == 0 else { return nil }
        var out = Data()
        var index = digits.startIndex
        while index < digits.endIndex {
            let next = digits.index(index, offsetBy: 2)
            guard let byte = UInt8(digits[index..<next], radix: 16) else { return nil }
            out.append(byte)
            index = next
        }
        return out
    }

    static func stamp(_ date: Date) -> String {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "HH:mm:ss.SSS"
        return f.string(from: date)
    }

    func render(header: String = "") -> String {
        var lines: [String] = []
        if !header.isEmpty { lines.append(header) }
        for e in entries {
            lines.append("\(Self.stamp(e.at))Z \(e.kind.rawValue) \(e.text)")
        }
        let gates = entries.filter { $0.kind == .gate }
        if !gates.isEmpty {
            lines.append("--- gate verdicts ---")
            lines.append(contentsOf: gates.map { $0.text })
        }
        return lines.joined(separator: "\n")
    }
}
