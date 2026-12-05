package im.plrs.passbook.reader;

import android.nfc.FormatException;
import android.nfc.NdefMessage;
import android.nfc.Tag;
import android.nfc.tech.Ndef;
import android.nfc.tech.NdefFormatable;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.NdefRecords;
import im.plrs.passbook.reader.protocol.TagLock;
import im.plrs.passbook.reader.protocol.TagSession;
import im.plrs.passbook.reader.protocol.TagWriter;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Basic tag writing on the tag {@link TagSessionHandler} holds (feature {@code tagWrite}, with {@code tagWriteRecord}):
 * {@code tagCommand} (Type 2 frames over {@code NfcA}) and {@code tagWrite} (NDEF through {@code Ndef} or
 * {@code NdefFormatable}). Both need a {@code write} session; {@link TagSession} bounds its window. The rules live in
 * {@link TagWriter}. {@code frames}, {@code responses} and records can carry a tag password and are never logged.
 */
final class TagWriteHandler implements BridgeHandler {
    private static final String FEATURE = "tagWrite";
    private static final String RECORD_FEATURE = "tagWriteRecord";
    private static final int ID_MAX = 100;

    private final ReaderContext ctx;
    private final TagSessionHandler sessions;
    private final NfcController nfc;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** Main thread only: one op in flight, like the relay on iOS. */
    private boolean busy;

    TagWriteHandler(ReaderContext ctx, TagSessionHandler sessions, NfcController nfc) {
        this.ctx = ctx; this.sessions = sessions; this.nfc = nfc;
    }

    /** The seam for the device-credential hold fetch: a permanent lock is refused until it exists. */
    static TagLock holdAllowsLock() { return TagLock.NONE; }

    @Override public Set<String> ops() { return Set.of("tagCommand", "tagWrite"); }
    @Override public List<String> features() { return nfc.available() ? List.of(FEATURE, RECORD_FEATURE) : List.of(); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (ctx.version() != 2 || !ctx.feature(FEATURE)) return;
        String id = message.optString("id");
        if (!validId(id)) return;
        if (!ctx.page.open()) {
            // Only the scanner document may write: any other page of the origin gets the same refusal as a bad run.
            String other = validId(message.optString("session")) ? message.optString("session") : id;
            if (message.optString("op").equals("tagCommand")) sendCommand(id, other, List.of(), true); else sendFailed(id, other, "UNSUPPORTED");
            return;
        }
        String session = message.optString("session");
        if (!validId(session)) session = id;
        if (message.optString("op").equals("tagCommand")) command(id, session, message.optJSONArray("frames"));
        else write(id, session, message.optJSONArray("ndef"), message.optString("lock"));
    }

    private static boolean validId(String id) { return !id.isEmpty() && id.length() <= ID_MAX; }

    private void command(String id, String session, JSONArray array) {
        List<String> frames = new ArrayList<>();
        for (int i = 0; array != null && i < array.length() && i <= 32; i++) frames.add(array.optString(i));
        TagSession state = sessions.session();
        TagSession.Claim claim = state.claim(session);
        TagSessionIo.Held held = sessions.held();
        TagSession.Link link = held == null ? null : held.type2();
        if (frames.isEmpty() || frames.size() > 32 || busy || claim == null || link == null || !"type2".equals(held.info.type())) {
            sendCommand(id, session, List.of(), true);
            return;
        }
        long generation = claim.generation();
        busy = true;
        run(() -> {
            TagWriter.CommandResult result = TagWriter.command(link, claim.chip(), frames, () -> state.window(generation));
            ctx.handler.post(() -> {
                busy = false;
                boolean refused = result.outcome() != TagWriter.Outcome.DONE && result.outcome() != TagWriter.Outcome.LOST;
                sendCommand(id, session, result.responses(), refused);
                if (result.outcome() == TagWriter.Outcome.LOST) state.tagLost(generation);
                else if (result.outcome() == TagWriter.Outcome.EXPIRED) state.expire();
            });
        }, () -> sendCommand(id, session, List.of(), true));
    }

    private void write(String id, String session, JSONArray array, String lockName) {
        TagSession state = sessions.session();
        TagSession.Claim claim = state.claim(session);
        TagSessionIo.Held held = sessions.held();
        if (claim == null || busy || held == null || held.tag == null) { sendFailed(id, session, "UNSUPPORTED"); return; }
        long generation = claim.generation();
        if (state.window(generation) == TagSession.Window.EXPIRED) {
            sendFailed(id, session, "TAG_LOST");
            state.expire();
            return;
        }
        boolean lock = lockName.equals("permanent");
        List<NdefRecords.Item> items = new ArrayList<>();
        for (int i = 0; array != null && i < array.length() && i <= NdefRecords.MAX_RECORDS; i++) {
            JSONObject item = array.optJSONObject(i);
            items.add(item == null ? null : new NdefRecords.Item(item.optString("type", null), item.optString("value", null)));
        }
        NdefRecords.Parsed parsed = NdefRecords.parse(items);
        String type = held.info.type();
        boolean typeOk = "type3".equals(type) || "type4".equals(type) || "type5".equals(type) || (type == null && "isodep".equals(held.info.tech()));
        if (parsed.refusal() != null || !typeOk || !(lockName.equals("none") || lock) || (lock && holdAllowsLock() != TagLock.PERMANENT)) {
            sendFailed(id, session, "UNSUPPORTED");
            return;
        }
        busy = true;
        run(() -> {
            AndroidNdefPort port = new AndroidNdefPort(held);
            TagWriter.WriteResult result;
            // A Secure-tier tag (NTAG 424 DNA) keeps a SUN template in its NDEF file: a Basic write must never replace it.
            if (TagWriter.refusesBasicWrite(held.link, held.info.tech(), type)) {
                ctx.handler.post(() -> { busy = false; sendFailed(id, session, "UNSUPPORTED"); });
                return;
            }
            try { result = TagWriter.write(port, parsed.records(), lock, () -> state.window(generation)); }
            finally { port.close(); }
            ctx.handler.post(() -> {
                busy = false;
                switch (result.verdict()) {
                    case WRITTEN -> sendWritten(id, session, held.info, result.readBack());
                    case EXPIRED -> { sendFailed(id, session, "TAG_LOST"); state.expire(); }
                    case GONE -> sendFailed(id, session, "TAG_LOST");
                    default -> {
                        sendFailed(id, session, result.code());
                        if (result.code().equals("TAG_LOST")) state.tagLost(generation);
                    }
                }
            });
        }, () -> sendFailed(id, session, "UNSUPPORTED"));
    }

    private void run(Runnable job, Runnable rejected) {
        try { io.execute(job); }
        catch (RejectedExecutionException destroyed) { busy = false; rejected.run(); }
    }

    private void sendCommand(String id, String session, List<String> responses, boolean refused) {
        ctx.handler.post(() -> {
            JSONObject event = ctx.message("tagCommand");
            ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", session);
            ReaderContext.put(event, "responses", new JSONArray(responses));
            if (refused) ReaderContext.put(event, "refused", "APDU_REFUSED");
            ctx.send(event);
        });
    }

    private void sendFailed(String id, String session, String code) {
        ctx.handler.post(() -> {
            JSONObject event = ctx.message("tagWriteFailed");
            ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", session); ReaderContext.put(event, "code", code);
            ctx.send(event);
        });
    }

    private void sendWritten(String id, String session, NdefReader.Tag info, NdefReader.Ndef readBack) {
        String type = info.type() != null ? info.type() : "isodep".equals(info.tech()) ? "type4" : null;
        NdefReader.Tag read = new NdefReader.Tag(info.uid(), info.uidRandom(), info.tech(), readBack, type, info.chip(), null, null, null);
        JSONObject tag = NfcHandler.tagJson(read);
        ReaderContext.put(tag, "source", "native");
        ctx.handler.post(() -> {
            JSONObject event = ctx.message("tagWritten");
            ReaderContext.put(event, "id", id); ReaderContext.put(event, "session", session); ReaderContext.put(event, "tag", tag);
            ctx.send(event);
        });
    }

    @Override public void onDestroy() { io.shutdownNow(); }

    /** {@code Ndef} or {@code NdefFormatable} on the held tag. The earlier {@code NfcA}/{@code IsoDep} connection is closed first: one tech at a time. */
    private static final class AndroidNdefPort implements TagWriter.NdefPort {
        private final TagSessionIo.Held held;
        private Ndef ndef;
        private NdefFormatable formatable;

        AndroidNdefPort(TagSessionIo.Held held) { this.held = held; }

        @Override public TagWriter.Info open() throws IOException {
            held.close();
            Tag tag = held.tag;
            ndef = Ndef.get(tag);
            if (ndef != null) {
                ndef.connect();
                return new TagWriter.Info(TagWriter.Kind.NDEF, ndef.isWritable(), ndef.getMaxSize());
            }
            formatable = NdefFormatable.get(tag);
            if (formatable != null) {
                formatable.connect();
                return new TagWriter.Info(TagWriter.Kind.FORMATABLE, true, -1);
            }
            return new TagWriter.Info(TagWriter.Kind.NONE, false, 0);
        }

        @Override public void write(byte[] message) throws IOException {
            try {
                NdefMessage built = new NdefMessage(message);
                if (ndef != null) ndef.writeNdefMessage(built); else formatable.format(built);
            } catch (FormatException bad) {
                throw new TagWriter.Unsupported();
            }
        }

        @Override public void lock() throws IOException {
            // A freshly formatted tag has no Ndef connection to lock through; makeReadOnly may also be refused by the chip.
            if (ndef == null || !ndef.makeReadOnly()) throw new TagWriter.Unsupported();
        }

        @Override public NdefReader.Ndef readBack() throws IOException {
            if (ndef == null) return null;
            try {
                NdefMessage back = ndef.getNdefMessage();
                return back == null ? null : NdefReader.parse(back.toByteArray());
            } catch (FormatException bad) {
                return null;
            }
        }

        void close() {
            TagSessionIo.closeQuietly(ndef == null ? null : ndef::close);
            TagSessionIo.closeQuietly(formatable == null ? null : formatable::close);
        }
    }
}
