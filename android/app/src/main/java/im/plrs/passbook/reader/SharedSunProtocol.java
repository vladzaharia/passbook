package im.plrs.passbook.reader;

import java.util.Base64;
import java.util.Locale;
import java.util.regex.Pattern;
import org.json.JSONObject;

/** The strict v2 command and sealed-only response. Do not forward an input object or a host packet. */
final class SharedSunProtocol {
    static final String CAPTURE = "sharedSunCapture";
    static final String CANCEL = "sharedSunCancel";
    private static final Pattern UUID7 = Pattern.compile(
        "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-7[0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}");
    private static final Pattern ENCODED = Pattern.compile("[A-Za-z0-9_-]+");

    record Intent(String operation, String action, long expiresAt, String signature) {}
    record Command(String id, Intent intent) {}

    static boolean operation(String op) { return CAPTURE.equals(op) || CANCEL.equals(op); }

    private static String text(JSONObject json, String name, int min, int max) {
        Object value = json.opt(name);
        return value instanceof String s && s.length() >= min && s.length() <= max ? s : null;
    }

    private static String encoded(JSONObject json, String name, int min, int max) {
        String s = text(json, name, min, max);
        return s != null && ENCODED.matcher(s).matches() ? s : null;
    }

    private static String canonicalBytes(JSONObject json, String name, int min, int max) {
        String value = encoded(json, name, min, max);
        if (value == null) return null;
        try {
            byte[] decoded = Base64.getUrlDecoder().decode(value);
            return Base64.getUrlEncoder().withoutPadding().encodeToString(decoded).equals(value) ? value : null;
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    private static String uuid(JSONObject json, String key) {
        String value = text(json, key, 36, 36);
        return value != null && UUID7.matcher(value).matches() ? value : null;
    }

    private static long number(JSONObject json, String key) {
        Object value = json.opt(key);
        if (!(value instanceof Number n)) return -1;
        long whole = n.longValue();
        return whole >= 0 && whole <= 9_007_199_254_740_991L && whole == n.doubleValue() ? whole : -1;
    }

    static Command parse(JSONObject frame) {
        String id = uuid(frame, "id");
        if (id == null || number(frame, "version") != 2) return null;
        Object op = frame.opt("op");
        if (CANCEL.equals(op)) return frame.length() == 3 ? new Command(id, null) : null;
        if (!CAPTURE.equals(op) || frame.length() != 4) return null;
        JSONObject intent = frame.optJSONObject("intent");
        if (intent == null || intent.length() != 4) return null;
        String operation = uuid(intent, "idempotencyKey");
        String action = text(intent, "actionId", 1, 32);
        String signature = encoded(intent, "signature", 43, 43);
        long expiresAt = number(intent, "expiresAt");
        if (operation == null || id.equalsIgnoreCase(operation) || action == null || signature == null || expiresAt < 0)
            return null;
        return new Command(id, new Intent(operation, action, expiresAt, signature));
    }

    static String canonical(String id) { return id.toLowerCase(Locale.ROOT); }

    static JSONObject envelope(JSONObject input, SharedSunHost.Binding binding) {
        if (input == null || input.length() != 7 || number(input, "version") != 1) return null;
        String reader = text(input, "readerId", 1, 64);
        long generation = number(input, "readerGeneration");
        String ephemeral = canonicalBytes(input, "ephemeral", 87, 87);
        String iv = canonicalBytes(input, "iv", 16, 16);
        String ciphertext = canonicalBytes(input, "ciphertext", 24, 2048);
        String signature = canonicalBytes(input, "signature", 86, 86);
        if (!binding.readerId().equals(reader) || binding.readerGeneration() != generation
            || ephemeral == null || iv == null || ciphertext == null || signature == null) return null;
        JSONObject sealed = new JSONObject();
        ReaderContext.put(sealed, "version", 1);
        ReaderContext.put(sealed, "readerId", reader);
        ReaderContext.put(sealed, "readerGeneration", generation);
        ReaderContext.put(sealed, "ephemeral", ephemeral);
        ReaderContext.put(sealed, "iv", iv);
        ReaderContext.put(sealed, "ciphertext", ciphertext);
        ReaderContext.put(sealed, "signature", signature);
        return sealed;
    }

    static JSONObject event(String id, JSONObject sealed) {
        JSONObject frame = new JSONObject();
        ReaderContext.put(frame, "version", 2);
        ReaderContext.put(frame, "id", id);
        ReaderContext.put(frame, "event", sealed == null ? "sharedSunCancelled" : CAPTURE);
        if (sealed != null) ReaderContext.put(frame, "sealed", sealed);
        return frame;
    }
}
