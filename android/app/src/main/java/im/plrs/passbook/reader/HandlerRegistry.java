package im.plrs.passbook.reader;

import java.util.List;

/**
 * The one place handlers are constructed and ordered. A new feature adds its line to {@link #all()}; lifecycle hooks
 * run in this order, and the first handler claiming an op serves it, so {@link IgnoredOpsHandler} stays last.
 */
final class HandlerRegistry {
    final NfcHandler nfc;
    final HardwareHandler hardware;
    final ScanHandler scan;
    final BarcodeHandler barcode;
    final CameraHandler camera;
    final InsetsHandler insets;
    final LinkRouter links;
    final SignInHandler signIn;
    final DeviceModeHandler deviceMode;
    private final HandshakeHandler handshake;
    private final SecondaryDisplayHandler secondary;
    private final TagSessionHandler tagSessions;
    private final TagWriteHandler tagWrite;
    private final ReaderContext ctx;
    private final SharedSunHandler sharedSun;
    private final ReadersHandler readers;

    HandlerRegistry(ReaderContext ctx) { this(ctx, null); }

    /** Only native managed provisioning may supply a host. Ordinary builds stay unavailable. */
    HandlerRegistry(ReaderContext ctx, SharedSunHost host) {
        this.ctx = ctx;
        nfc = new NfcHandler(ctx);
        hardware = new HardwareHandler(ctx, nfc);
        scan = new ScanHandler(ctx, nfc);
        nfc.bind(scan);
        barcode = new BarcodeHandler(ctx, scan, hardware);
        camera = new CameraHandler(ctx);
        insets = new InsetsHandler(ctx);
        signIn = new SignInHandler(ctx);
        links = new LinkRouter(ctx, signIn);
        secondary = new SecondaryDisplayHandler(ctx);
        deviceMode = new DeviceModeHandler(ctx, secondary);
        handshake = new HandshakeHandler(ctx, nfc, hardware);
        tagSessions = new TagSessionHandler(ctx, nfc.controller);
        tagWrite = new TagWriteHandler(ctx, tagSessions, nfc.controller);
        readers = new ReadersHandler(ctx);
        sharedSun = new SharedSunHandler(ctx, host,
            () -> !scan.busy() && !scan.oneShotActive() && !nfc.controller.occupied()
                && !tagWrite.busy() && !readers.busy() && !ctx.windowBusy("shared"),
            () -> { nfc.controller.stop(); readers.onPause(); },
            () -> { readers.onResume(); scan.resumeReader(); });
    }

    List<BridgeHandler> all() {
        return List.of(
            handshake,
            sharedSun,
            nfc,
            scan,
            barcode,
            camera,
            hardware,
            signIn,
            links,
            new ShellHandler(ctx),
            new LayoutReporter(ctx, secondary::addRegions),
            insets,
            new NavigationHandler(ctx),
            secondary,
            tagSessions,
            tagWrite,
            new WebChromeHandler(ctx),
            new DownloadHandler(ctx),
            new DiagnosticsHandler(ctx),
            deviceMode,
            deviceMode.lockTask,
            new BrightnessHandler(ctx, deviceMode::allowsBrightness),
            new ScanEngineHandler(ctx, hardware),
            readers,
            new IgnoredOpsHandler());
    }
}
