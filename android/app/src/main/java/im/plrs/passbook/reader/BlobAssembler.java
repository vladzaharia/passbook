package im.plrs.passbook.reader;

import java.io.ByteArrayOutputStream;
import java.util.Base64;
import org.json.JSONObject;

/**
 * Puts the page helper's chunks back together. The helper reads a {@code blob:} URL in the page, then posts
 * {@code {t:'blob', id, name, mime, size, seq, last, data}} with {@code data} standard Base64, in order. One download at
 * a time: a new id drops the old one. Nothing here trusts the page: size, order and encoding are all checked.
 */
final class BlobAssembler {
    static final int MAX_CHUNK_CHARS = 800_000;
    static final int MAX_ID = 100;

    enum Status { MORE, DONE, REFUSED }

    record Blob(String name, String mime, byte[] bytes) {}

    record Outcome(Status status, String reason, Blob blob) {
        static Outcome more() { return new Outcome(Status.MORE, null, null); }
        static Outcome refused(String reason) { return new Outcome(Status.REFUSED, reason, null); }
    }

    private final long cap;
    private String id;
    private String name;
    private String mime;
    private int next;
    private long size;
    private ByteArrayOutputStream bytes;

    BlobAssembler(long capBytes) { cap = capBytes; }

    Outcome accept(JSONObject message) {
        String sent = message.optString("id", "");
        if (sent.isEmpty() || sent.length() > MAX_ID) return Outcome.refused("BAD_MESSAGE");
        if (message.has("error")) { reset(); return Outcome.refused(message.optString("error").equals("TOO_LARGE") ? "TOO_LARGE" : "READ"); }
        long declared = message.optLong("size", -1);
        int seq = message.optInt("seq", -1);
        String data = message.optString("data", null);
        if (declared < 0 || seq < 0 || data == null || data.length() > MAX_CHUNK_CHARS) return reject("BAD_MESSAGE");
        if (declared > cap) return reject("TOO_LARGE");
        if (!sent.equals(id)) {
            if (seq != 0) return reject("OUT_OF_ORDER");
            reset();
            id = sent; name = message.optString("name", ""); mime = message.optString("mime", ""); size = declared;
            bytes = new ByteArrayOutputStream((int) Math.min(declared, 1 << 20));
        } else if (seq != next || declared != size) return reject("OUT_OF_ORDER");
        byte[] chunk;
        try { chunk = Base64.getDecoder().decode(data); }
        catch (IllegalArgumentException bad) { return reject("BAD_BASE64"); }
        if (bytes.size() + (long) chunk.length > cap || bytes.size() + (long) chunk.length > size) return reject("TOO_LARGE");
        bytes.write(chunk, 0, chunk.length);
        next++;
        if (!message.optBoolean("last", false)) return Outcome.more();
        if (bytes.size() != size) return reject("BAD_MESSAGE");
        Blob blob = new Blob(DownloadPolicy.sanitizeName(name, mime), DownloadPolicy.cleanMime(mime), bytes.toByteArray());
        reset();
        return new Outcome(Status.DONE, null, blob);
    }

    private Outcome reject(String reason) { reset(); return Outcome.refused(reason); }

    void reset() { id = null; name = null; mime = null; next = 0; size = 0; bytes = null; }
}
