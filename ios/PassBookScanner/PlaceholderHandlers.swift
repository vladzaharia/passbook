/// The handlers later packages fill in. Each is inert until it claims ops and advertises a feature.
extension BridgeRouter {
    @MainActor
    func registerPlaceholders() {
        register(ShellHandler())
        register(SceneRoles())
        register(TagSessionHandler())
        register(TagWriteHandler())
        register(DownloadHandler())
        register(DiagnosticsHandler())
        register(LockTaskHandler())
    }
}
