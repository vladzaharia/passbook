package im.plrs.passbook.reader.protocol;

import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * The hold a shell fetched from the server, parsed and checked: a Java copy of {@code parseTagHold} and {@code verifyTagHold}
 * in {@code nfc-tag-writes.ts}, driven by {@code test/vectors/tag-hold.json}. Strict and fail-closed: anything that does not
 * parse is null, which the caller answers {@code HOLD_UNVERIFIED}. Pure; the fetch is {@link im.plrs.passbook.reader.HoldVerifier}.
 */
public final class TagHold {
    public static final long MAX_WINDOW_MS = 5 * 60_000L;
    private static final long MAX_SAFE = 9_007_199_254_740_991L;
    private static final Set<String> KEYS = Set.of("id", "intent", "uid", "chip", "lock", "expiresAt", "state", "purpose", "challenge", "part2Sha256");
    private static final Pattern HEX = Pattern.compile("^[0-9a-fA-F]+$");
    private static final Pattern PRINTABLE = Pattern.compile("^[\\x20-\\x7E]*$");

    public static final String UNVERIFIED = "HOLD_UNVERIFIED", UID_MISMATCH = "HOLD_UID_MISMATCH", INTENT_MISMATCH = "HOLD_INTENT_MISMATCH", EXPIRED = "HOLD_EXPIRED";

    public final String id, intent, uid, lock, purpose, challenge, part2Sha256;
    public final long expiresAt;

    private TagHold(String id, String intent, String uid, String lock, long expiresAt, String purpose, String challenge, String part2Sha256) {
        this.id = id; this.intent = intent; this.uid = uid; this.lock = lock; this.expiresAt = expiresAt;
        this.purpose = purpose; this.challenge = challenge; this.part2Sha256 = part2Sha256;
    }

    /** The bind a verified blank hold carries. */
    public record Bind(String challenge, String part2Sha256) {}

    /** The result of {@link #verify}: {@code code} is null when it holds. */
    public record Verdict(String code, TagLock lock, long expiresAt, String purpose, Bind bind) {
        public boolean ok() { return code == null; }
        static Verdict refused(String code) { return new Verdict(code, TagLock.NONE, 0, null, null); }
    }

    private static String text(JSONObject o, String key, int min, int max) {
        Object v = o.opt(key);
        if (!(v instanceof String s) || s.length() < min || s.length() > max) return null;
        return s;
    }

    private static boolean hex(String s, int... bytes) {
        if (s == null || !HEX.matcher(s).matches()) return false;
        for (int n : bytes) if (s.length() == n * 2) return true;
        return false;
    }

    /** The 200 body of the hold fetch, or null when it is not exactly a hold. */
    public static TagHold parse(String body) {
        if (body == null) return null;
        JSONObject o;
        try {
            JSONTokener t = new JSONTokener(body);
            if (t.nextClean() != '{') return null;
            t.back();
            o = new JSONObject(t);
            if (t.nextClean() != 0) return null;
        } catch (JSONException | RuntimeException bad) { return null; }
        for (java.util.Iterator<String> it = o.keys(); it.hasNext();) if (!KEYS.contains(it.next())) return null;
        String id = text(o, "id", 1, 64), intent = text(o, "intent", 1, 16), uid = text(o, "uid", 1, 20);
        String lock = text(o, "lock", 1, 16), state = text(o, "state", 1, 16);
        if (id == null || intent == null || uid == null || lock == null || state == null) return null;
        if (!intent.equals("write") && !intent.equals("program")) return null;
        if (!hex(uid, 4, 7, 8, 10)) return null;
        if (!lock.equals("none") && !lock.equals("password") && !lock.equals("permanent")) return null;
        if (!state.equals("started")) return null;
        if (o.has("chip")) {
            String chip = text(o, "chip", 0, 40);
            if (chip == null || !PRINTABLE.matcher(chip).matches()) return null;
        }
        Object at = o.opt("expiresAt");
        if (!(at instanceof Integer || at instanceof Long)) return null;
        long expiresAt = ((Number) at).longValue();
        if (expiresAt < 0 || expiresAt > MAX_SAFE) return null;
        String purpose = null, challenge = null, hash = null;
        if (o.has("purpose")) {
            purpose = text(o, "purpose", 1, 16);
            if (purpose == null || (!purpose.equals("rekey") && !purpose.equals("blank"))) return null;
        }
        if (o.has("challenge")) { challenge = text(o, "challenge", 1, 64); if (!hex(challenge, 16)) return null; }
        if (o.has("part2Sha256")) { hash = text(o, "part2Sha256", 1, 128); if (!hex(hash, 32)) return null; }
        if ((challenge == null) != (hash == null)) return null;
        if (challenge != null && purpose == null) return null;
        if (purpose != null && !intent.equals("program")) return null;
        return new TagHold(id, intent, uid, lock, expiresAt, purpose, challenge, hash);
    }

    /** Id, intent, UID, program lock, window, in that order; the window is capped at five minutes from {@code nowMs}. */
    public static Verdict verify(TagHold hold, String wantId, String wantIntent, String wantUid, long nowMs) {
        if (hold == null || wantId == null || !hold.id.equals(wantId)) return Verdict.refused(UNVERIFIED);
        if (!hold.intent.equals(wantIntent)) return Verdict.refused(INTENT_MISMATCH);
        if (wantUid == null || !hold.uid.toUpperCase(Locale.ROOT).equals(wantUid.toUpperCase(Locale.ROOT))) return Verdict.refused(UID_MISMATCH);
        if (hold.intent.equals("program") && !hold.lock.equals("none")) return Verdict.refused(UNVERIFIED);
        if (hold.expiresAt <= nowMs) return Verdict.refused(EXPIRED);
        TagLock lock = switch (hold.lock) { case "permanent" -> TagLock.PERMANENT; case "password" -> TagLock.PASSWORD; default -> TagLock.NONE; };
        Bind bind = hold.challenge == null ? null : new Bind(hold.challenge, hold.part2Sha256);
        return new Verdict(null, lock, Math.min(hold.expiresAt, nowMs + MAX_WINDOW_MS), hold.purpose, bind);
    }
}
