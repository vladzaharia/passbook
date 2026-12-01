import Foundation

/// The token the server parses (`parseNativeUserAgent` in `src/shared/contracts/native-shell.ts`).
enum NativeUserAgent {
    static let marker = "PassBookStaff"

    /// `PassBookStaff/<version> (ios)`; a version the server's pattern would refuse becomes `0`.
    static func applicationName(version: String?) -> String {
        let valid = version.map { $0.range(of: #"^[0-9A-Za-z][0-9A-Za-z.+-]{0,31}$"#, options: .regularExpression) != nil } ?? false
        return "\(marker)/\(valid ? version! : "0") (ios)"
    }

    static var bundleApplicationName: String {
        applicationName(version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String)
    }
}
