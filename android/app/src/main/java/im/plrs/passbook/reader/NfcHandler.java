package im.plrs.passbook.reader;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.nfc.NfcAdapter;
import androidx.core.content.ContextCompat;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.VasReader;
import java.nio.charset.StandardCharsets;
import java.util.List;
import org.json.JSONObject;

/** The bridge-facing side of {@link NfcController}: turns reads into scan events and adapter errors into status text. */
final class NfcHandler implements BridgeHandler, NfcController.Listener {
    final NfcController controller;
    private final ReaderContext ctx;
    private ScanHandler scan;
    private boolean lastAvailable;
    private final BroadcastReceiver stateReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context context, Intent intent) {
            if (!ctx.foreground || !NfcAdapter.ACTION_ADAPTER_STATE_CHANGED.equals(intent.getAction())) return;
            boolean available = controller.available();
            if (available == lastAvailable) return;
            lastAvailable = available;
            scan.resumeReader(); ctx.report.run();
        }
    };

    NfcHandler(ReaderContext ctx) { this.ctx = ctx; controller = new NfcController(ctx.activity, this); }

    @Override public List<String> features() {
        return controller.available() ? List.of("tagReadRecord") : List.of();
    }

    void bind(ScanHandler scan) { this.scan = scan; }
    void noteAvailability() { lastAvailable = controller.available(); }

    @Override public void onResume() {
        ContextCompat.registerReceiver(ctx.activity, stateReceiver,
            new IntentFilter(NfcAdapter.ACTION_ADAPTER_STATE_CHANGED), ContextCompat.RECEIVER_NOT_EXPORTED);
    }
    @Override public void onPause() { ctx.activity.unregisterReceiver(stateReceiver); }
    @Override public void onDestroy() { controller.destroy(); }

    /** The contract's {@code TagRead} without {@code source}: the caller adds it where the shape needs it. */
    static JSONObject tagJson(NdefReader.Tag tag) {
        return tagJson(tag, false);
    }

    static JSONObject tagJson(NdefReader.Tag tag, boolean recordEnabled) {
        JSONObject read = new JSONObject();
        ReaderContext.put(read, "uid", tag.uid()); ReaderContext.put(read, "uidRandom", tag.uidRandom());
        ReaderContext.put(read, "tech", tag.tech());
        if (tag.type() != null) ReaderContext.put(read, "type", tag.type());
        if (tag.chip() != null) ReaderContext.put(read, "chip", tag.chip());
        if (tag.ndefWritable() != null) ReaderContext.put(read, "ndefWritable", tag.ndefWritable());
        if (tag.capacity() != null) ReaderContext.put(read, "capacity", tag.capacity());
        if (tag.locked() != null) ReaderContext.put(read, "locked", tag.locked());
        if (tag.ndef() != null) {
            JSONObject ndef = new JSONObject();
            ReaderContext.put(ndef, "type", tag.ndef().type()); ReaderContext.put(ndef, "value", tag.ndef().value());
            ReaderContext.put(read, "ndef", ndef);
            var capture = tag.ndef().capture();
            if (capture != null) {
                boolean present = capture.state().equals("present");
                boolean validId = tag.uid() != null && !tag.uidRandom() && tag.uid().length() != 16;
                boolean complete = validId && "a".equals(tag.tech()) && "type2".equals(tag.type());
                String state = complete ? capture.state() : "malformed";
                if (recordEnabled) {
                    JSONObject record = new JSONObject();
                    ReaderContext.put(record, "location", "type2");
                    ReaderContext.put(record, "state", state);
                    if (complete && present) ReaderContext.put(record, "bytes", capture.bytes());
                    ReaderContext.put(read, "record", record);
                }
                if (!state.equals("absent") && (!present || !complete || !recordEnabled))
                    ReaderContext.put(read, "incomplete", true);
            }
        }
        return read;
    }

    @Override public void tag(NdefReader.Tag tag) {
        if (ctx.version() != 2) return;
        JSONObject read = tagJson(tag, ctx.feature("tagReadRecord"));
        String data = tag.uid() == null ? "" : tag.uid();
        if (tag.ndef() != null) data += ":" + tag.ndef().type() + ":" + tag.ndef().value();
        if (tag.ndef() != null && tag.ndef().capture() != null)
            data += ":" + tag.ndef().capture().state() + ":" + tag.ndef().capture().bytes();
        JSONObject event = ctx.message("scan");
        ReaderContext.put(event, "source", "nfc-tag"); ReaderContext.put(event, "tag", read);
        // The gate drops the same tag read again within two seconds.
        boolean sent = scan.deliver(event, ReaderContext.fingerprint(data.getBytes(StandardCharsets.UTF_8)));
        if (scan.oneShotActive()) scan.finishOneShot(sent);
    }

    @Override public void read(VasReader.Read read) {
        JSONObject event = ctx.message("scan");
        ReaderContext.put(event, "source", "apple-vas"); ReaderContext.put(event, "passTypeIdentifier", read.passTypeIdentifier());
        ReaderContext.put(event, "cryptogram", android.util.Base64.encodeToString(read.cryptogram(), android.util.Base64.NO_WRAP));
        scan.deliver(event, ReaderContext.fingerprint(read.cryptogram()));
    }

    @Override public void error(String code) {
        if (scan.busy()) return;
        ctx.notice(switch (code) {
            case "AUTHENTICATION_REQUIRED" -> "Open Wallet and authenticate, then tap again.";
            case "PASS_NOT_FOUND" -> "No matching pass. Check the configured Pass Type IDs.";
            case "TAP_LOST" -> "Hold the phone steady and tap again.";
            case "UNSUPPORTED_TAG" -> "This tag type is not supported.";
            case "UNSUPPORTED_CARD", "UNSUPPORTED_WALLET" -> "Present an NFC-enabled Apple Wallet pass.";
            default -> "Reader error (" + code + "). Tap again.";
        });
    }
}
