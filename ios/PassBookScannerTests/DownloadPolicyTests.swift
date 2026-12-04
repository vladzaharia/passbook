import XCTest
@testable import PassBookScanner

@MainActor
final class FakeSharePresenter: SharePresenting {
    var shown: [URL] = []
    var accept = true
    var done: (@MainActor () -> Void)?
    func present(file: URL, done: @escaping @MainActor () -> Void) -> Bool {
        guard accept else { return false }
        shown.append(file)
        self.done = done
        return true
    }
}

final class DownloadPolicyTests: XCTestCase {
    private let trusted = DownloadPolicy.Source(scheme: "https", host: "passbook.mobile", port: nil)
    private let evil = DownloadPolicy.Source(scheme: "https", host: "evil.example", port: nil)

    func testSanitizedNameDropsSeparatorsControlsAndDirectionMarks() {
        XCTAssertEqual(DownloadPolicy.sanitizedName("../../etc/passwd"), "etcpasswd")
        XCTAssertEqual(DownloadPolicy.sanitizedName("a\\b:c*d?.csv"), "abcd.csv")
        XCTAssertEqual(DownloadPolicy.sanitizedName("inv\u{202E}cod.exe\n"), "invcod.bin")
        XCTAssertEqual(DownloadPolicy.sanitizedName("setup.APK"), "setup.bin")
        XCTAssertEqual(DownloadPolicy.sanitizedName("report.pdf"), "report.pdf")
        XCTAssertEqual(DownloadPolicy.sanitizedName(".hidden"), "hidden")
        XCTAssertEqual(DownloadPolicy.sanitizedName("   "), "download")
        XCTAssertEqual(DownloadPolicy.sanitizedName(nil), "download")
        XCTAssertEqual(DownloadPolicy.sanitizedName("..."), "download")
    }

    func testSanitizedNameCapsLengthKeepingTheExtension() {
        let name = DownloadPolicy.sanitizedName(String(repeating: "a", count: 300) + ".csv")
        XCTAssertEqual(name.count, DownloadPolicy.maxNameLength)
        XCTAssertTrue(name.hasSuffix(".csv"))
        XCTAssertEqual(DownloadPolicy.sanitizedName(String(repeating: "b", count: 300)).count, DownloadPolicy.maxNameLength)
    }

    func testDownloadFromTheTrustedOriginIsAdmitted() {
        let url = URL(string: "https://passbook.mobile/api/export.csv")
        XCTAssertEqual(DownloadPolicy.admit(url: url, source: trusted, startedAsDownload: true), .download)
        XCTAssertEqual(DownloadPolicy.admit(url: url, source: trusted, startedAsDownload: false), .notADownload)
    }

    func testUntrustedOriginsAreRefused() {
        let own = URL(string: "https://passbook.mobile/x.csv")
        let other = URL(string: "https://evil.example/x.csv")
        XCTAssertEqual(DownloadPolicy.admit(url: own, source: evil, startedAsDownload: true), .refuse)
        XCTAssertEqual(DownloadPolicy.admit(url: other, source: trusted, startedAsDownload: true), .refuse)
        XCTAssertEqual(DownloadPolicy.admit(url: URL(string: "http://passbook.mobile/x"), source: trusted, startedAsDownload: true), .refuse)
        XCTAssertEqual(DownloadPolicy.admit(url: URL(string: "file:///etc/hosts"), source: trusted, startedAsDownload: true), .refuse)
    }

    func testBlobAndDataThroughTheFakeSink() async throws {
        let blob = URL(string: "blob:https://passbook.mobile/6f1c")
        XCTAssertEqual(DownloadPolicy.admit(url: blob, source: trusted, startedAsDownload: true), .download)
        XCTAssertEqual(DownloadPolicy.admit(url: blob, source: evil, startedAsDownload: true), .refuse)
        XCTAssertEqual(DownloadPolicy.admit(url: blob, source: trusted, startedAsDownload: false), .notADownload)
        XCTAssertEqual(DownloadPolicy.admit(url: URL(string: "blob:https://evil.example/1"), source: trusted, startedAsDownload: true), .refuse)
        let data = URL(string: "data:text/csv;base64,YSxiCg==")
        XCTAssertEqual(DownloadPolicy.admit(url: data, source: trusted, startedAsDownload: true), .download)
        XCTAssertEqual(DownloadPolicy.admit(url: data, source: trusted, startedAsDownload: false), .refuse)
        XCTAssertEqual(DownloadPolicy.admit(url: data, source: evil, startedAsDownload: true), .refuse)
        let huge = URL(string: "data:text/plain;base64," + String(repeating: "A", count: Int(DownloadPolicy.maxBytes) * 2))
        XCTAssertEqual(DownloadPolicy.admit(url: huge, source: trusted, startedAsDownload: true), .refuse)
    }

    func testAttachmentResponsesFollowTheSameRules() {
        let url = URL(string: "https://passbook.mobile/api/export")
        XCTAssertEqual(DownloadPolicy.admit(response: url, source: trusted, contentDisposition: "Attachment; filename=a.csv", canShow: true, expectedLength: 10), .download)
        XCTAssertEqual(DownloadPolicy.admit(response: url, source: trusted, contentDisposition: nil, canShow: false, expectedLength: -1), .download)
        XCTAssertEqual(DownloadPolicy.admit(response: url, source: trusted, contentDisposition: nil, canShow: true, expectedLength: 10), .notADownload)
        XCTAssertEqual(DownloadPolicy.admit(response: url, source: trusted, contentDisposition: "inline", canShow: true, expectedLength: 10), .notADownload)
        XCTAssertEqual(DownloadPolicy.admit(response: url, source: evil, contentDisposition: "attachment", canShow: true, expectedLength: 10), .refuse)
        XCTAssertEqual(DownloadPolicy.admit(response: url, source: trusted, contentDisposition: "attachment", canShow: true, expectedLength: DownloadPolicy.maxBytes + 1), .refuse)
    }

    @MainActor
    func testSinkDeliversAndDeletesTheTempFile() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("pb-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let presenter = FakeSharePresenter()
        let sink = DownloadSink(presenter: presenter, root: root)
        let file = try XCTUnwrap(sink.destination(suggestedName: "../a/b.csv", expectedLength: 4))
        XCTAssertEqual(file.lastPathComponent, "ab.csv")
        XCTAssertEqual(file.deletingLastPathComponent().deletingLastPathComponent().standardizedFileURL, root.standardizedFileURL)
        try Data("a,b\n".utf8).write(to: file)
        XCTAssertTrue(sink.deliver(file))
        XCTAssertEqual(presenter.shown, [file])
        XCTAssertTrue(FileManager.default.fileExists(atPath: file.path))
        presenter.done?()
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.deletingLastPathComponent().path))
    }

    @MainActor
    func testSinkDeletesWhenNothingCanBeShownAndRefusesOversize() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("pb-test-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: root) }
        let presenter = FakeSharePresenter()
        presenter.accept = false
        let sink = DownloadSink(presenter: presenter, root: root)
        XCTAssertNil(sink.destination(suggestedName: "big.bin", expectedLength: DownloadPolicy.maxBytes + 1))
        let file = try XCTUnwrap(sink.destination(suggestedName: "a.txt", expectedLength: -1))
        try Data("x".utf8).write(to: file)
        XCTAssertFalse(sink.deliver(file))
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    @MainActor
    func testPrintIsRateLimited() {
        let print = PrintController()
        var clock = Date(timeIntervalSince1970: 1000)
        print.now = { clock }
        XCTAssertTrue(print.admitRequest())
        clock = clock.addingTimeInterval(1)
        XCTAssertFalse(print.admitRequest())
        clock = clock.addingTimeInterval(PrintController.minInterval)
        XCTAssertTrue(print.admitRequest())
    }
}
