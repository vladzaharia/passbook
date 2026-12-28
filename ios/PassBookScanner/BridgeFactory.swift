/// The handlers the app registers, in order, and the ones other code reaches into.
struct BridgeKit {
    let router: BridgeRouter
    let scan: ScanHandler
    let customerDisplay: CustomerDisplayHandler
    let displays: SceneRoles
    let capabilities: CapabilitiesHandler
    let ready: LoadReadyHandler
    let signIn: SignInHandler
    let links: LinkRouter
    let tagMachine: TagSessionMachine
    let sharedCapture: SharedCaptureHandler
    let deviceMode: DeviceModeHandler?
    let brightness: BrightnessHandler
}

/// One place that builds the handler list, for the view controller and for tests.
enum BridgeFactory {
    @MainActor
    static func make(hardware: ScannerHardware, state: BridgeState, context: BridgeContext,
                     deviceMode: DeviceModeHandler? = nil, holds: HoldFetching? = nil,
                     displaySource: DisplaySource = SecondaryDisplayHosts.shared,
                     sharedTrust: SharedCaptureTrust? = nil, sharedReader: SharedCaptureReader? = nil) -> BridgeKit {
        let router = BridgeRouter(state: state, emitter: context.emitter, context: context)
        let scan = ScanHandler(hardware: hardware, state: state, emitter: context.emitter)
        let customerDisplay = CustomerDisplayHandler(isArmed: { [weak scan] in scan?.armed ?? false })
        let capabilities = CapabilitiesHandler(hardware: hardware, state: state, emitter: context.emitter)
        context.onDocumentInvalidated = { [weak capabilities] in capabilities?.refresh() }
        scan.onPause = { [weak customerDisplay] in customerDisplay?.setStatus(.ready) }
        capabilities.router = router
        router.register(scan)
        router.register(TagReadHandler(hardware: hardware, scan: scan))
        let clock = SystemTagSessionClock()
        let tagMachine = TagSessionMachine(
            emitter: context.emitter, clock: clock,
            makePort: { request, events in CoreNFCTagSession.make(prompt: request.prompt, events: events) },
            onActiveChange: { [weak hardware] active in
                hardware?.tagSessionActive = active
                hardware?.setNFCReading(active)
            }, holds: holds, recordEnabled: { state.handshake.tagReadRecord })
        router.register(TagSessionHandler(machine: tagMachine, clock: clock, isAvailable: { CoreNFCTagSession.available },
                                          isBusy: { [weak scan, weak hardware] in (scan?.isBusy ?? false) || (hardware?.tagReading ?? false) }))
        router.register(TagWriteHandler(machine: tagMachine, isAvailable: { CoreNFCTagSession.available }))
        let shared = SharedCaptureHandler(emitter: context.emitter, clock: clock, trust: sharedTrust, reader: sharedReader,
                                          surface: { [weak context, weak router] in
            guard router?.profile().locks == false else { return nil }
            return SharedCapturePaths.surface(recorded: context?.mainDocumentPath, current: context?.webView?.url)
        }, busy: { [weak scan, weak hardware] in
            (scan?.isBusy ?? true) || (hardware?.tagReading ?? true) || (hardware?.readingNFC ?? true)
        }, onActive: { [weak hardware, weak scan] active in
            if active { scan?.sharedCaptureChanged(true) }
            hardware?.sharedCaptureActive = active
            hardware?.setNFCReading(active)
            if !active { scan?.sharedCaptureChanged(false) }
        }, onFeaturesChanged: { [weak capabilities] in capabilities?.refresh() })
        router.register(shared)
        router.register(HapticHandler())
        router.register(customerDisplay)
        let signIn = SignInHandler(auth: SystemAuthSession(window: { [weak context] in context?.window }))
        let links = LinkRouter()
        links.signIn = signIn
        router.register(signIn)
        router.register(links)
        router.registerPlaceholders()
        let brightness = BrightnessHandler(window: { [weak context] in context?.window },
                                           allowed: { [weak router] in router?.profile().allows(op: "brightness", body: [:]) ?? false })
        router.register(brightness)
        if let deviceMode { router.register(deviceMode) }
        router.register(capabilities)
        let ready = LoadReadyHandler()
        router.register(ready)
        let displays = SceneRoles(source: displaySource, state: state, emitter: context.emitter, legacy: customerDisplay.model)
        router.register(displays)
        return BridgeKit(router: router, scan: scan, customerDisplay: customerDisplay, displays: displays, capabilities: capabilities, ready: ready, signIn: signIn, links: links,
                         tagMachine: tagMachine, sharedCapture: shared, deviceMode: deviceMode, brightness: brightness)
    }
}
