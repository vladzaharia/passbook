/// Claims no op: tells the shell the page said hello, so the launch cover goes when the web app is up.
@MainActor
final class LoadReadyHandler: BridgeHandler {
    let ops: Set<String> = []
    let features: [String] = []
    var onReady: (() -> Void)?

    func handle(_ message: BridgeMessage, reply: BridgeEmitter) {}
    func helloReceived(_ message: BridgeMessage) { onReady?() }
}
