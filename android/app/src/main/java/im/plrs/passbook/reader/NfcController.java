package im.plrs.passbook.reader;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.NfcA;
import android.nfc.tech.NfcB;
import android.nfc.tech.NfcF;
import android.nfc.tech.NfcV;
import android.os.Bundle;
import im.plrs.passbook.reader.protocol.ApduAllowList;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.VasReader;
import java.io.IOException;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

public final class NfcController {
    public interface Listener {
        void read(VasReader.Read read);
        void tag(NdefReader.Tag tag);
        void error(String code);
    }
    private final Activity activity;
    private final Listener listener;
    private final NfcAdapter adapter;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicBoolean reading = new AtomicBoolean();
    private volatile IsoDep active;
    private volatile int generation;
    private volatile boolean enabled;
    private List<String> lastIds = List.of();
    private boolean lastVas;
    private boolean lastTags;
    /** A tag session owns reader mode: found tags go to it, and {@link #start} and {@link #stop} only record what scanning wants. */
    private volatile Consumer<Tag> sink;
    private final ReaderModeState mode = new ReaderModeState();
    private boolean wantRun;
    private List<String> wantIds = List.of();
    private boolean wantVas;
    private boolean wantTags;

    public NfcController(Activity activity, Listener listener) {
        this.activity = activity;
        this.listener = listener;
        adapter = NfcAdapter.getDefaultAdapter(activity);
    }

    public boolean supported() {
        return adapter != null && activity.getPackageManager().hasSystemFeature(PackageManager.FEATURE_NFC);
    }
    public boolean available() { return supported() && adapter.isEnabled(); }
    public boolean isReading() { return enabled && available(); }

    public void start(List<String> identifiers) { start(identifiers, true, false); }

    /** Wallet VAS and third-party tags share one reader mode; VAS goes first and 6A82 falls through to the tag. */
    public void start(List<String> identifiers, boolean vas, boolean tags) {
        wantRun = true; wantIds = List.copyOf(identifiers); wantVas = vas; wantTags = tags;
        if (sink == null) begin(identifiers, vas, tags);
    }

    /**
     * Hands every tag found to {@code held} (on the reader thread) until {@link #release}, whatever scanning wants.
     * False when NFC is unavailable.
     */
    public boolean hold(Consumer<Tag> held) {
        if (!available()) return false;
        sink = held;
        if (!enabled) begin(List.of(), false, false);
        return enabled;
    }

    /** The session ended: reader mode goes back to what scanning asked for. */
    public void release() {
        if (sink == null) return;
        sink = null;
        halt();
        if (wantRun) begin(wantIds, wantVas, wantTags);
    }

    /** The activity resumed or paused: reader mode lives exactly as long as it is resumed (N5). */
    public void resumed(boolean value) { mode.resumed(value); refresh(); }

    /** An external transport opened or settled a write or keying window: reader mode goes off, then back on. */
    public void externalWrite(boolean open) {
        if (mode.externalWrite() == open) return;
        mode.externalWrite(open); refresh();
    }

    /** The page's {@code inputs.nfc}; not wired until the I1 contract lands. */
    void nfcSwitch(ReaderModeState.Switch value) { mode.nfcSwitch(value); refresh(); }

    private void refresh() {
        if (sink != null) return;
        if (wantRun) begin(wantIds, wantVas, wantTags); else halt();
    }

    private void begin(List<String> identifiers, boolean vas, boolean tags) {
        if (sink == null && !mode.readerModeOn(available())) { halt(); return; }
        // Restarting reader mode can drop a tap in progress: skip it when nothing changed.
        if (enabled && vas == lastVas && tags == lastTags && identifiers.equals(lastIds)) return;
        halt();
        if (!available()) return;
        enabled = true;
        lastIds = List.copyOf(identifiers); lastVas = vas; lastTags = tags;
        int current = generation;
        Bundle extras = new Bundle();
        extras.putInt(NfcAdapter.EXTRA_READER_PRESENCE_CHECK_DELAY, 250);
        try {
            adapter.enableReaderMode(activity, tag -> discover(tag, identifiers, vas, tags, current),
                NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_NFC_B
                    | NfcAdapter.FLAG_READER_NFC_F | NfcAdapter.FLAG_READER_NFC_V
                    | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK | NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS, extras);
        } catch (IllegalStateException | SecurityException | UnsupportedOperationException exception) {
            enabled = false;
            listener.error("NFC_UNAVAILABLE");
        }
    }

    private void discover(Tag tag, List<String> ids, boolean vas, boolean tags, int current) {
        Consumer<Tag> held = sink;
        if (held != null) {
            worker.execute(() -> { if (enabled && current == generation) held.accept(tag); });
            return;
        }
        if (!reading.compareAndSet(false, true)) return;
        worker.execute(() -> {
            VasReader.Read result = null;
            NdefReader.Tag found = null;
            String failure = null;
            IsoDep connection = IsoDep.get(tag);
            NfcA nfcA = NfcA.get(tag);
            NfcV nfcV = NfcV.get(tag);
            NfcF nfcF = NfcF.get(tag);
            try {
                if (!enabled || current != generation) return;
                byte[] tagId = tag.getId();
                String access = NdefReader.tagAccess(tags, connection != null, nfcA != null, NfcB.get(tag) != null,
                    nfcV != null, nfcF != null, tagId == null ? 0 : tagId.length);
                if ("IGNORE".equals(access)) return;
                if (access != null) throw new VasReader.ReadException(access);
                if (vas && (!tags || (connection != null && !ids.isEmpty()))) {
                    try {
                        if (connection == null) throw new VasReader.ReadException("UNSUPPORTED_CARD");
                        active = connection;
                        connection.setTimeout(2500);
                        connection.connect();
                        if (!enabled || current != generation) return;
                        result = new VasReader().read(connection::transceive, ids);
                    } catch (VasReader.ReadException exception) {
                        if (!tags || !NdefReader.fallsThroughToTag(exception.code)) throw exception;
                    }
                }
                if (result == null && tags) found = readTag(tag, connection, nfcA, nfcV != null, nfcF != null, current);
            } catch (VasReader.ReadException exception) { failure = exception.code; }
            catch (IOException exception) { failure = "TAP_LOST"; }
            catch (RuntimeException exception) { failure = "INVALID_RESPONSE"; }
            finally {
                if (connection != null) {
                    try { connection.close(); }
                    catch (IOException | RuntimeException exception) { if (failure == null) failure = "NFC_CLOSE_FAILED"; }
                }
                if (nfcA != null) {
                    try { nfcA.close(); }
                    catch (IOException | RuntimeException exception) { if (failure == null) failure = "NFC_CLOSE_FAILED"; }
                }
                active = null;
                reading.set(false);
            }
            VasReader.Read read = result;
            NdefReader.Tag other = found;
            String error = failure;
            activity.runOnUiThread(() -> {
                if (!enabled || current != generation) return;
                if (error != null) listener.error(error);
                else if (read != null) listener.read(read);
                else if (other != null) listener.tag(other);
            });
        });
    }

    private NdefReader.Tag readTag(Tag tag, IsoDep isoDep, NfcA nfcA, boolean nfcV, boolean nfcF, int current) throws IOException {
        byte[] id = tag.getId();
        if (id == null || !enabled || current != generation) return null;
        String tech = NdefReader.techName(isoDep != null, nfcA != null, NfcB.get(tag) != null, nfcV, nfcF);
        NdefReader.Ndef ndef = null;
        try {
            if (isoDep != null) {
                if (!isoDep.isConnected()) { active = isoDep; isoDep.setTimeout(2500); isoDep.connect(); }
                ndef = NdefReader.readType4(isoDep::transceive);
            } else if (nfcA != null && nfcA.getSak() == 0) {
                active = null;
                nfcA.setTimeout(1000);
                nfcA.connect();
                ndef = NdefReader.readType2(nfcA::transceive);
            }
        } catch (IOException | IllegalArgumentException exception) {
            ndef = null; // The tag left mid-read: report what was read, the UID.
        }
        String uid = NdefReader.uidReportable(id) ? canonicalUid(id, tech) : null;
        if (uid == null && ndef == null) throw new VasReader.ReadException("UNSUPPORTED_TAG");
        String type = NdefReader.tagType(isoDep != null && ndef != null, nfcA == null ? -1 : nfcA.getSak(), nfcV, nfcF);
        return new NdefReader.Tag(uid, NdefReader.isRandomUid(id), tech, ndef, type, null, null, null, null);
    }

    /** ISO 15693 IDs are MSB-first in the contract and {@code getId} is LSB-first; other techs keep the platform's order. */
    static String canonicalUid(byte[] id, String tech) {
        return ApduAllowList.nativeUid(NdefReader.hex(id), tech);
    }

    /** Scanning no longer wants reader mode. A session in progress keeps it. */
    public void stop() {
        wantRun = false;
        if (sink == null) halt();
    }

    private void halt() {
        generation++;
        boolean wasEnabled = enabled;
        enabled = false;
        if (adapter != null && wasEnabled) {
            try { adapter.disableReaderMode(activity); }
            catch (IllegalStateException exception) { listener.error("NFC_UNAVAILABLE"); }
        }
        IsoDep connection = active;
        if (connection != null) {
            try { connection.close(); }
            catch (IOException exception) { listener.error("NFC_CLOSE_FAILED"); }
        }
    }
    public void destroy() { sink = null; wantRun = false; halt(); worker.shutdownNow(); }
}
