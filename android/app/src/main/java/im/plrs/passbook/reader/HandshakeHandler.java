package im.plrs.passbook.reader;

import java.util.Set;
import org.json.JSONObject;

/** Answers {@code hello} with {@code ready}: NFC state, capabilities and the advertised feature list. */
final class HandshakeHandler implements BridgeHandler {
    private final ReaderContext ctx;
    private final NfcHandler nfc;
    private final HardwareHandler hardware;

    HandshakeHandler(ReaderContext ctx, NfcHandler nfc, HardwareHandler hardware) {
        this.ctx = ctx; this.nfc = nfc; this.hardware = hardware;
    }

    @Override public Set<String> ops() { return Set.of("hello"); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        JSONObject ready = ctx.message("ready");
        ReaderContext.put(ready, "nfc", nfc.controller.available()); ReaderContext.put(ready, "ecp", false);
        ReaderContext.put(ready, "diagnostics", ctx.config.isLocal()); ReaderContext.put(ready, "appVersion", BuildConfig.VERSION_NAME);
        ReaderContext.put(ready, "capabilities", hardware.capabilities());
        ReaderContext.put(ready, "features", HardwareHandler.featureArray(ctx.features.get()));
        reply.send(ready);
    }
}
