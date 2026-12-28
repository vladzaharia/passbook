package im.plrs.passbook.reader;

import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/** Scan lifecycle: start/stop, tag one-shots, acknowledgements, verdicts, haptics and the one-read-at-a-time gate. */
final class ScanHandler implements BridgeHandler {
    static final List<String> FEATURES = List.of("scanAck", "scanSettle");
    private static final Set<String> OPS = Set.of("start", "stop", "tagRead", "tagCancel", "scanAck", "captured",
        "result", "dropped", "revise", "haptic");
    private final ReaderContext ctx;
    private final NfcHandler nfc;
    private final ScanGate gate = new ScanGate();
    private final VerdictStatus verdicts = new VerdictStatus();
    private boolean armed = true;
    private boolean vasOn = true;
    private boolean tagOn;
    private String oneShot;
    private final Runnable oneShotExpiry = this::expireOneShot;
    /** Runs only while a read holds the gate: until its acknowledgement, or its verdict on an older web. */
    private final Runnable expiry = new Runnable() {
        @Override public void run() {
            long now = SystemClock.elapsedRealtime();
            switch (gate.expire(now)) {
                case NO_VERDICT -> { ctx.notice("Unverified · no decision received"); ctx.send(ctx.message("timeout")); }
                case NO_ACK -> ctx.notice("Verifier did not respond. Scan again.");
                case NONE -> { }
            }
            if (gate.busy(now)) ctx.handler.postDelayed(this, 250);
        }
    };

    ScanHandler(ReaderContext ctx, NfcHandler nfc) { this.ctx = ctx; this.nfc = nfc; }

    private void expireOneShot() {
        if (oneShot == null) return;
        String expired = oneShot;
        oneShot = null;
        JSONObject ended = ctx.message("cancelled"); ReaderContext.put(ended, "id", expired);
        ctx.send(ended); resumeReader(); ctx.report.run();
    }

    @Override public Set<String> ops() { return OPS; }
    @Override public List<String> features() { return FEATURES; }

    @Override public void onHello() {
        endOneShot(); vasOn = true; tagOn = false; armed = false;
        gate.reset(); verdicts.hello(ctx.feature("scanSettle"));
        if (ctx.foreground) resumeReader();
    }

    @Override public void onPageStarted() {
        if (ctx.sharedCapture.getAsBoolean()) armed = false;
    }

    @Override public void onReset() {
        if (ctx.sharedCapture.getAsBoolean()) armed = false;
        ctx.keepAwake.accept(false);
        gate.reset(); verdicts.clear(); ctx.handler.removeCallbacks(expiry); endOneShot(); vasOn = true; tagOn = false; nfc.controller.stop();
    }

    @Override public void onPause() {
        if (ctx.sharedCapture.getAsBoolean()) armed = false;
        ctx.keepAwake.accept(false);
        endOneShot(); nfc.controller.stop(); gate.reset(); verdicts.clear(); ctx.handler.removeCallbacks(expiry);
    }

    @Override public void onResume() { resumeReader(); }

    @Override public void handle(JSONObject json, BridgeEmitter reply) {
        if (ctx.sharedCapture.getAsBoolean() && !Set.of("start", "stop").contains(json.optString("op"))) return;
        switch (json.optString("op")) {
            case "start": case "stop": startStop(json); break;
            case "tagRead": tagRead(json); break;
            case "tagCancel":
                if (ctx.version() == 2 && oneShot != null && oneShot.equals(json.optString("id"))) {
                    endOneShot(); resumeReader(); ctx.report.run();
                }
                break;
            case "scanAck": gate.ack(json.optString("id"), SystemClock.elapsedRealtime()); break;
            case "captured":
                if (ctx.config.isLocal() && gate.finish(json.optString("id"), SystemClock.elapsedRealtime())) {
                    ctx.notice("Read captured · unverified");
                }
                break;
            case "result":
                String outcome = json.optString("outcome");
                if (ctx.config.isLocal() || !VerdictStatus.validOutcome(outcome)) return;
                String resultId = json.optString("id");
                if (!gate.finish(resultId, SystemClock.elapsedRealtime())) return;
                write(verdicts.result(resultId, outcome));
                Vibrator vibrator = ctx.activity.getSystemService(Vibrator.class);
                if (verdicts.buzzOnResult() && vibrator != null && vibrator.hasVibrator()) {
                    vibrator.vibrate(VibrationEffect.createOneShot(100, VibrationEffect.DEFAULT_AMPLITUDE));
                }
                break;
            case "dropped":
                if (ctx.config.isLocal() || !ctx.feature("scanSettle")) return;
                String droppedId = json.optString("id");
                if (!gate.finish(droppedId, SystemClock.elapsedRealtime())) return;
                write(verdicts.dropped(droppedId, json.optString("reason")));
                break;
            case "revise":
                if (ctx.config.isLocal() || !ctx.feature("scanSettle")) return;
                write(verdicts.revise(json.optString("id"), json.optString("outcome")));
                break;
            case "haptic":
                JSONArray pattern = json.optJSONArray("pattern");
                int[] values = pattern == null ? null : new int[pattern.length()];
                for (int i = 0; values != null && i < values.length; i++) values[i] = pattern.optInt(i, -1);
                long[] timings = Haptics.timings(values);
                Vibrator buzz = ctx.activity.getSystemService(Vibrator.class);
                if (timings != null && buzz != null && buzz.hasVibrator()) buzz.vibrate(VibrationEffect.createWaveform(timings, -1));
                break;
            default: break;
        }
    }

    /** v2 start/stop name the formats to read; without them (and on v1) they mean wallet-vas, as before. */
    private void startStop(JSONObject json) {
        boolean start = json.optString("op").equals("start");
        JSONArray formats = ctx.version() == 2 ? json.optJSONArray("formats") : null;
        if (formats == null) {
            armed = start; vasOn = true; tagOn = false;
        } else {
            boolean vas = false, tags = false;
            for (int index = 0; index < formats.length(); index++) {
                vas |= formats.optString(index).equals("wallet-vas");
                tags |= formats.optString(index).equals("tag");
            }
            if (start) { armed = true; vasOn = vas; tagOn = tags; }
            else { vasOn &= !vas; tagOn &= !tags; armed = vasOn || tagOn; }
        }
        // A terminal reply can precede physical removal. Remember the last request but leave
        // the antenna alone until the managed host releases the field.
        if (ctx.sharedCapture.getAsBoolean()) return;
        resumeReader(); ctx.report.run();
    }

    private void tagRead(JSONObject json) {
        long timeout = json.optLong("timeoutMs");
        String id = json.optString("id");
        if (ctx.version() != 2 || id.isEmpty() || id.length() > 64 || timeout < 1 || timeout > 60000) return;
        endOneShot();
        oneShot = id;
        ctx.handler.postDelayed(oneShotExpiry, timeout);
        resumeReader(); ctx.report.run();
    }

    /** The Pause NFC / Start NFC button. */
    void toggleArmed() { armed = !armed; resumeReader(); ctx.report.run(); }

    /** The settings dialog opened: stop reading until it closes. */
    void settingsOpened() {
        ctx.configuring = true; ctx.keepAwake.accept(false); endOneShot(); nfc.controller.stop(); gate.reset(); verdicts.clear(); ctx.report.run();
    }
    void settingsClosed() { ctx.configuring = false; resumeReader(); ctx.report.run(); }

    boolean busy() { return gate.busy(SystemClock.elapsedRealtime()); }
    boolean oneShotActive() { return oneShot != null; }

    /** A one-shot tag read ended with a tag; cancel it on the page if the tag could not be delivered. */
    void finishOneShot(boolean sent) {
        endOneShot();
        if (!sent) ctx.send(ctx.message("cancelled"));
        resumeReader(); ctx.report.run();
    }

    private void endOneShot() { oneShot = null; ctx.handler.removeCallbacks(oneShotExpiry); }

    void resumeReader() {
        boolean vas = armed && vasOn, tags = (armed && tagOn) || oneShot != null;
        if (!ctx.foreground || !ctx.isReady() || ctx.configuring || ctx.sharedCapture.getAsBoolean() || !(vas || tags)) nfc.controller.stop();
        else nfc.controller.start(ctx.config.passTypeIds(), vas, tags);
        nfc.noteAvailability();
        ctx.keepAwake.accept(InsetsPlan.keepAwake(armed, ctx.foreground, ctx.isReady(), ctx.configuring));
        ctx.ui.scanLabel(armed ? "Pause NFC" : "Start NFC");
        ctx.notice(idleText());
    }

    private String idleText() {
        return !ctx.isReady() ? "Waiting for verifier connection" : !armed || ctx.configuring ? "NFC paused"
            : nfc.controller.isReading() ? "Barcode ready · NFC capture unverified" : "NFC unavailable · barcode ready";
    }

    private void write(VerdictStatus.Write write) {
        if (write == null) return;
        ctx.notice(write.text() == null ? idleText() : write.text());
        ctx.ui.noticeColor(write.color());
    }

    /** Starts one read: the gate admits it, the page gets the event. False when it was dropped. */
    boolean deliver(JSONObject event, String fingerprint) {
        if (ctx.sharedCapture.getAsBoolean()) return false;
        if (!ctx.foreground || !ctx.isReady()) { ctx.notice("Connect the verifier before scanning."); return false; }
        boolean acks = ctx.feature("scanAck") && !ctx.config.isLocal();
        ScanGate.Begin begin = gate.begin(event.optString("source"), fingerprint, SystemClock.elapsedRealtime(), acks);
        if (begin.admit() == ScanGate.Admit.BUSY) { ctx.notice("Finish the current scan first."); return false; }
        if (begin.admit() == ScanGate.Admit.DUPLICATE) return false;
        ctx.handler.removeCallbacks(expiry); ctx.handler.postDelayed(expiry, 250);
        ReaderContext.put(event, "id", begin.id()); ReaderContext.put(event, "readAt", System.currentTimeMillis());
        verdicts.delivered(begin.id());
        ctx.notice(ctx.config.isLocal() ? "Read captured · unverified" : "Checking…");
        if (!ctx.send(event)) { gate.reset(); ctx.notice("Verifier disconnected. Scan again."); return false; }
        return true;
    }
}
