package im.plrs.passbook.reader;

import java.text.Normalizer;
import java.util.Iterator;
import java.util.List;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * The customer-display message the shell hands the second-screen page, mirroring {@code downgradeDisplayMessage}
 * (customer-display-bridge.ts) and {@code downgradeCustomerView} (scan-customer.ts). The page says its level in a hello; from
 * level 2 a valid message passes unchanged, below it {@code level} goes and the view is downgraded, or removed when it is not
 * a valid view (fail closed). Shared vectors: {@code test/vectors/customer-display-level2.json}.
 */
final class CustomerDisplayBridge {
    /** {@code DISPLAY_MESSAGE_MAX_BYTES}, in UTF-8 bytes. */
    static final int MAX_BYTES = 16 * 1024;
    /** The page's hello is a few keys; anything larger is not one. */
    static final int MAX_HELLO_BYTES = 1024;
    static final int LEVEL = 2;

    private static final Set<String> STATUSES = Set.of("ready", "checking", "accepted", "checkedOut", "rejected", "failed");
    /** The keys {@code downgradeCustomerView} strips. */
    private static final List<String> LEVEL2_KEYS = List.of("liveCode", "partial", "direction", "progress", "until", "glyph", "mark", "route", "lane");
    private static final Set<String> BASE_KEYS = Set.of("v", "ref", "at", "where", "band", "greet", "chips", "panel", "lines", "milestone", "test", "figure", "welcome", "screen");
    private static final Set<String> SCREENS = Set.of("ready", "review", "ok", "hold", "see_desk");
    private static final Set<String> GO_GLYPHS = Set.of("check", "check-circle", "arrow", "door-open", "walk", "ticket", "wave", "star", "sparkles", "gift", "none");
    private static final Set<String> DESK_GLYPHS = Set.of("bell", "staff", "desk", "chat", "info", "hand-raised", "dots");
    private static final Set<String> ROUTES = Set.of("ahead", "left", "right", "ahead-left", "ahead-right", "up", "down", "back");

    /** {@code SCAN_ICONS} (src/passkit/template/scan-display/icons.ts); the vectors carry the list and a test compares it. */
    static final Set<String> ICONS = Set.of(
        "user", "users", "child", "accessible", "id-card", "crown", "star", "gem",
        "award", "medal", "trophy", "sparkles", "ticket", "door-open", "armchair", "map-pin",
        "mic", "music", "parking", "key", "cloakroom", "coffee", "utensils", "wine",
        "cake", "vegetarian", "gluten-free", "gift", "stamp", "coins", "wallet", "card",
        "percent", "tag", "dumbbell", "pool", "health", "info", "hand", "calendar",
        "infinity", "clock", "plane");
    private static final Set<String> TONES = Set.of("neutral", "teal", "violet", "gold");
    private static final Set<String> KINDS = Set.of("membership", "loyalty", "balance", "ticket", "offer", "access", "details", "note", "custom");

    private CustomerDisplayBridge() { }

    /** The level in a page's hello ({@code DisplayPageHelloSchema}): an integer 1 to 9, else absent (null). Unknown keys are ignored. */
    static Integer helloLevel(String json) {
        if (json == null || utf8Length(json) > MAX_HELLO_BYTES) return null;
        JSONObject hello = parseObject(json);
        if (hello == null) return null;
        Long level = integer(hello.opt("level"));
        return level != null && level >= 1 && level <= 9 ? (int) (long) level : null;
    }

    /**
     * What a page at {@code level} (null: 1) gets for {@code raw}, or null when the message is dropped: over {@link #MAX_BYTES},
     * not a JSON object, or an invalid {@code status}, {@code revision}, {@code branding} or {@code sound}. From level 2 it is
     * {@code raw} unchanged. Below, {@code level} is removed and {@code view} is downgraded; a {@code view} that is not null or
     * a valid view is removed. Other keys, known or not, stay.
     */
    static String message(String raw, Integer level) {
        if (raw == null || utf8Length(raw) > MAX_BYTES) return null;
        JSONObject in = parseObject(raw);
        if (in == null) return null;
        if (!(in.opt("status") instanceof String status) || !STATUSES.contains(status)) return null;
        Long revision = integer(in.opt("revision"));
        if (revision == null || revision < 0 || !validBranding(in.opt("branding"))) return null;
        if (in.has("sound") && !(in.opt("sound") instanceof Boolean)) return null;
        // `display` has no .catch in the schema: present, it must be an object (its own fields read tolerantly).
        if (in.has("display") && !(in.opt("display") instanceof JSONObject)) return null;
        if (level != null && level >= LEVEL) return raw;
        JSONObject out = copy(in);
        out.remove("level");
        Object view = in.opt("view");
        if (view != null && view != JSONObject.NULL) {
            if (view instanceof JSONObject v && validView(v)) put(out, "view", downgrade(v));
            else out.remove("view");
        }
        return out.toString();
    }

    /** {@code downgradeCustomerView} for a client below level 2: {@code hold} reads as {@code see_desk} and every level-2 key goes. */
    static JSONObject downgrade(JSONObject view) {
        JSONObject out = copy(view);
        for (String key : LEVEL2_KEYS) out.remove(key);
        if ("hold".equals(view.opt("screen"))) put(out, "screen", "see_desk");
        return out;
    }

    /**
     * One script, run in the page, that reads {@code d.hello_} (stored by the page's {@code d.hello(value)} call) and delivers {@code raw} (level 2 and up) or {@code downgraded}
     * (below) in the same turn, so a navigation cannot slip in between the read and the delivery. The level rule is
     * {@link #helloLevel}: a plain object of at most {@link #MAX_HELLO_BYTES} UTF-8 bytes with an integer {@code level} 1 to 9.
     * {@code d} is the page's {@code PassBookCustomerDisplay}.
     */
    static String deliverScript(String raw, String downgraded) {
        return "var h=d.hello_,l=1;if(h&&typeof h==='object'&&!Array.isArray(h)){var j=JSON.stringify(h);"
            + "if(typeof j==='string'&&new TextEncoder().encode(j).length<=" + MAX_HELLO_BYTES + "&&Number.isInteger(h.level)&&h.level>=1&&h.level<=9)l=h.level;}"
            + "if(typeof d.onmessage==='function')d.onmessage({data:l>=" + LEVEL + "?" + JSONObject.quote(raw) + ":" + JSONObject.quote(downgraded) + "});";
    }

    /** The script for {@code raw}, or null when it is dropped. A message valid at level 2 is valid below it. */
    static String deliverScript(String raw) {
        String downgraded = message(raw, null);
        return downgraded == null ? null : deliverScript(raw, downgraded);
    }

    /** {@code ScanCustomerViewSchema}: strict keys, scalar limits and the screen matrix. Text lengths count UTF-16 units, as zod does. */
    static boolean validView(JSONObject view) {
        for (Iterator<String> keys = view.keys(); keys.hasNext();) {
            String key = keys.next();
            if (!BASE_KEYS.contains(key) && !LEVEL2_KEYS.contains(key)) return false;
        }
        Long v = integer(view.opt("v")), at = integer(view.opt("at"));
        if (v == null || v != 1 || text(view.opt("ref"), 1, 64) == null || at == null || at < 0) return false;
        if (text(view.opt("where"), 0, 40) == null) return false;
        if (!(view.opt("screen") instanceof String screen) || !SCREENS.contains(screen)) return false;
        if (!validBand(view.opt("band")) || !nullableText(view.opt("greet"), 24) || !validChips(view.opt("chips"))) return false;
        if (!validPanel(view.opt("panel")) || !validLines(view.opt("lines"))) return false;
        Object milestone = view.opt("milestone");
        if (!(milestone == JSONObject.NULL || milestone instanceof String m && Set.of("count", "all_in", "reward").contains(m))) return false;
        if (!(view.opt("test") instanceof Boolean)) return false;
        if (view.has("figure") && text(view.opt("figure"), 0, 24) == null) return false;
        if (view.has("welcome") && text(view.opt("welcome"), 0, 40) == null) return false;
        boolean desk = screen.equals("hold") || screen.equals("see_desk");
        if (view.has("liveCode") && !Boolean.TRUE.equals(view.opt("liveCode"))) return false;
        if (view.has("partial") && !Boolean.TRUE.equals(view.opt("partial"))) return false;
        if (view.has("direction") && !(view.opt("direction") instanceof String d && (d.equals("in") || d.equals("out")))) return false;
        if (view.has("until") && text(view.opt("until"), 0, 24) == null) return false;
        if (view.has("mark") && !(view.opt("mark") instanceof String mark && mark.matches("[0-9a-f]{64}"))) return false;
        if (view.has("route") && !(view.opt("route") instanceof String route && ROUTES.contains(route))) return false;
        if (view.has("lane") && !validLane(view.opt("lane"))) return false;
        if (view.has("progress")) {
            if (!(view.opt("progress") instanceof JSONObject progress) || progress.length() != 2) return false;
            Long n = integer(progress.opt("n")), goal = integer(progress.opt("goal"));
            if (n == null || goal == null || n < 0 || n > 20 || goal < 1 || goal > 20 || n > goal) return false;
            if (!screen.equals("ok") && !screen.equals("review")) return false;
        }
        if (view.has("partial") && !screen.equals("ok")) return false;
        if (desk) for (String key : List.of("liveCode", "partial", "progress", "until")) if (view.has(key)) return false;
        if (view.has("glyph")) {
            if (!(view.opt("glyph") instanceof String glyph) || !(GO_GLYPHS.contains(glyph) || DESK_GLYPHS.contains(glyph))) return false;
            boolean deskGlyph = DESK_GLYPHS.contains(glyph);
            if ((screen.equals("ok") && deskGlyph) || (desk && !deskGlyph)) return false;
        }
        return true;
    }

    private static boolean validBand(Object value) {
        if (!(value instanceof JSONObject band)) return false;
        for (Iterator<String> keys = band.keys(); keys.hasNext();) { String key = keys.next(); if (!key.equals("headline") && !key.equals("sub")) return false; }
        return text(band.opt("headline"), 0, 40) != null && nullableText(band.opt("sub"), 40);
    }

    private static boolean validChips(Object value) {
        if (!(value instanceof JSONArray chips) || chips.length() > 2) return false;
        for (int i = 0; i < chips.length(); i++) if (!validChip(chips.opt(i))) return false;
        return true;
    }

    /** {@code ScanChipSchema}. */
    private static boolean validChip(Object value) {
        return value instanceof JSONObject chip && chip.opt("id") instanceof String && text(chip.opt("text"), 1, 16) != null
            && inSet(chip.opt("tone"), TONES) && icon(chip.opt("icon"), true);
    }

    /** {@code ScanDisplayPanelSchema}, or null. */
    private static boolean validPanel(Object value) {
        if (value == JSONObject.NULL) return true;
        if (!(value instanceof JSONObject panel) || !(panel.opt("id") instanceof String) || !inSet(panel.opt("kind"), KINDS)
            || !nullableText(panel.opt("title"), 24) || !icon(panel.opt("icon"), true)
            || !(panel.opt("tone") == JSONObject.NULL || inSet(panel.opt("tone"), TONES))
            || !(panel.opt("rows") instanceof JSONArray rows) || rows.length() < 1 || rows.length() > 6) return false;
        for (int i = 0; i < rows.length(); i++) if (!(rows.opt(i) instanceof JSONObject row && validRow(row))) return false;
        return true;
    }

    /** {@code ScanDisplayRowSchema}, by {@code type}. Text limits count UTF-16 units, as zod does. */
    private static boolean validRow(JSONObject row) {
        if (!(row.opt("id") instanceof String) || !(row.opt("type") instanceof String type)) return false;
        switch (type) {
            case "heading": return text(row.opt("text"), 0, 24) != null && nullableText(row.opt("detail"), 24);
            case "field":
                return text(row.opt("label"), 0, 20) != null && text(row.opt("value"), 0, 48) != null && icon(row.opt("icon"), true) && row.opt("strong") instanceof Boolean;
            case "big":
                return nullableText(row.opt("label"), 20) && text(row.opt("value"), 0, 12) != null && nullableText(row.opt("unit"), 12)
                    && (row.opt("tone") == JSONObject.NULL || inSet(row.opt("tone"), TONES));
            case "columns": {
                if (!inSet(row.opt("size"), Set.of("big", "normal")) || !(row.opt("oneLine") instanceof Boolean)) return false;
                boolean big = "big".equals(row.opt("size"));
                return items(row, 2, 4, item -> text(item.opt("label"), 0, 12) != null && text(item.opt("value"), 0, 16) != null
                    && (!big || ((String) item.opt("value")).codePointCount(0, ((String) item.opt("value")).length()) <= 8));
            }
            case "progress": {
                Long goal = integer(row.opt("goal")), rewards = integer(row.opt("rewards"));
                return number(row.opt("value")) && goal != null && goal >= 1 && goal <= 1000 && (row.opt("before") == JSONObject.NULL || number(row.opt("before")))
                    && inSet(row.opt("style"), Set.of("stamps", "bar")) && icon(row.opt("icon"), true) && rewards != null && rewards >= 0
                    && text(row.opt("caption"), 0, 48) != null;
            }
            case "money": {
                if (!nullableText(row.opt("label"), 20) || !number(row.opt("amount")) || text(row.opt("text"), 0, 16) == null || !(row.opt("low") instanceof Boolean)
                    || !(row.opt("before") == JSONObject.NULL || number(row.opt("before"))) || !(row.opt("change") == JSONObject.NULL || number(row.opt("change")))
                    || !(row.opt("currency") == JSONObject.NULL || row.opt("currency") instanceof String c && c.matches("[A-Z]{3}"))
                    || !(row.opt("pending") instanceof JSONArray pending) || pending.length() > 6) return false;
                for (int i = 0; i < pending.length(); i++) if (!(pending.opt(i) instanceof String)) return false;
                return true;
            }
            case "history":
                if (!(row.opt("empty") == JSONObject.NULL || row.opt("empty") instanceof String)) return false;
                return items(row, 0, 6, item -> (item.opt("at") == JSONObject.NULL || integer(item.opt("at")) != null)
                    && List.of("when", "amount", "where", "label").stream().allMatch(k -> item.opt(k) == JSONObject.NULL || item.opt(k) instanceof String)
                    && (item.opt("delta") == JSONObject.NULL || number(item.opt("delta"))) && item.opt("elsewhere") instanceof Boolean);
            case "image":
                return inSet(row.opt("source"), Set.of("thumbnail", "strip")) && (row.opt("url") == JSONObject.NULL || row.opt("url") instanceof String)
                    && row.opt("alt") instanceof String && nullableText(row.opt("title"), 32) && nullableText(row.opt("detail"), 40);
            case "chips": return items(row, 1, 4, CustomerDisplayBridge::validChip);
            case "list":
                return row.opt("pair") instanceof Boolean && row.opt("oneLine") instanceof Boolean && items(row, 1, 4, item -> item.opt("id") instanceof String
                    && icon(item.opt("icon"), false) && text(item.opt("text"), 0, 32) != null && nullableText(item.opt("detail"), 24));
            case "note": return text(row.opt("text"), 0, 140) != null && inSet(row.opt("tone"), Set.of("neutral", "info", "attention")) && icon(row.opt("icon"), true);
            case "divider": return true;
            default: return false;
        }
    }

    private static boolean items(JSONObject row, int min, int max, java.util.function.Predicate<JSONObject> check) {
        if (!(row.opt("items") instanceof JSONArray list) || list.length() < min || list.length() > max) return false;
        for (int i = 0; i < list.length(); i++) if (!(list.opt(i) instanceof JSONObject item && check.test(item))) return false;
        return true;
    }

    private static boolean icon(Object value, boolean nullable) {
        if (value == JSONObject.NULL) return nullable;
        return value instanceof String s && ICONS.contains(s);
    }

    private static boolean inSet(Object value, Set<String> allowed) {
        return value instanceof String s && allowed.contains(s);
    }

    private static boolean number(Object value) {
        return value instanceof Number n && !Double.isNaN(n.doubleValue()) && !Double.isInfinite(n.doubleValue());
    }

    private static boolean validLines(Object value) {
        if (!(value instanceof JSONArray lines) || lines.length() > 2) return false;
        for (int i = 0; i < lines.length(); i++) {
            if (!(lines.opt(i) instanceof JSONObject line) || line.length() != 2 || !icon(line.opt("icon"), false) || text(line.opt("text"), 0, 40) == null) return false;
        }
        return true;
    }

    /** {@code PlainLineSchema(10)}: trimmed, 1 to 10 characters, no controls, line separators or bidi marks. */
    private static boolean validLane(Object value) {
        if (!(value instanceof String raw)) return false;
        String lane = Normalizer.normalize(jsTrim(raw), Normalizer.Form.NFC);
        if (lane.length() < 1 || lane.length() > 10) return false;
        for (int i = 0; i < lane.length(); i++) {
            char c = lane.charAt(i);
            if (c <= 0x1f || (c >= 0x7f && c <= 0x9f) || c == 0x2028 || c == 0x2029 || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069)) return false;
        }
        return true;
    }

    /** {@code DisplayBrandingSchema}, nullable and optional: strict keys, a trimmed name of 1 to 120, {@code #rrggbb} or null, 64 hex or null. */
    private static boolean validBranding(Object value) {
        if (value == null || value == JSONObject.NULL) return true;
        if (!(value instanceof JSONObject branding) || branding.length() != 3 || !(branding.opt("name") instanceof String name)) return false;
        String trimmed = jsTrim(name);
        if (trimmed.length() < 1 || trimmed.length() > 120) return false;
        return nullOrMatches(branding, "accent", "#[0-9a-fA-F]{6}") && nullOrMatches(branding, "logoSha", "[0-9a-f]{64}");
    }

    private static boolean nullOrMatches(JSONObject object, String key, String pattern) {
        Object value = object.opt(key);
        return value == JSONObject.NULL || value instanceof String s && s.matches(pattern);
    }

    private static String text(Object value, int min, int max) {
        return value instanceof String s && s.length() >= min && s.length() <= max ? s : null;
    }

    private static boolean nullableText(Object value, int max) {
        return value == JSONObject.NULL || text(value, 0, max) != null;
    }

    /** A JSON integer, safe as in JavaScript (up to 2^53-1): not a boolean, and no fraction ({@code 2.0} is 2, as in JavaScript; {@code 2.5} is not one). */
    private static Long integer(Object value) {
        if (!(value instanceof Number number)) return null;
        double d = number.doubleValue();
        if (d != Math.rint(d) || Math.abs(d) > 9007199254740991.0) return null;
        return (long) d;
    }

    /** One strict-JSON object and nothing after it, or null. org.json alone also takes single quotes, bare keys and comments. */
    private static JSONObject parseObject(String text) {
        String strict = StrictJson.normalize(text);
        if (strict != null) strict = wellFormed(strict);
        if (strict == null || !strict.stripLeading().startsWith("{")) return null;
        try {
            JSONTokener tokener = new JSONTokener(strict);
            Object value = tokener.nextValue();
            return value instanceof JSONObject object ? object : null;
        } catch (JSONException e) {
            return null;
        }
    }

    /** The code unit at {@code i}, a raw char or a {@code \\uXXXX} escape (already checked to be well formed), and its length in the text. */
    private static int[] unitAt(String t, int i) {
        char c = t.charAt(i);
        if (c == '\\' && i + 1 < t.length() && t.charAt(i + 1) == 'u') return new int[] {Integer.parseInt(t.substring(i + 2, i + 6), 16), 6};
        return new int[] {c, c == '\\' ? 2 : 1};
    }

    /** {@code text} with each lone surrogate, raw or as a {@code \\uXXXX} escape, replaced by U+FFFD, as iOS and {@code TextEncoder} read it. */
    static String wellFormed(String text) {
        StringBuilder out = null;
        for (int i = 0; i < text.length(); ) {
            int[] u = unitAt(text, i);
            int next = i + u[1];
            boolean lone = false;
            if (Character.isHighSurrogate((char) u[0]) && u[1] != 2) {
                int[] n = next < text.length() ? unitAt(text, next) : null;
                if (n != null && Character.isLowSurrogate((char) n[0]) && n[1] != 2) next += n[1];
                else lone = true;
            } else if (Character.isLowSurrogate((char) u[0]) && u[1] != 2) lone = true;
            if (lone && out == null) out = new StringBuilder(text.length()).append(text, 0, i);
            if (out != null) out.append(lone ? (u[1] == 6 ? "\\ufffd" : "\uFFFD") : text.substring(i, next));
            i = next;
        }
        return out == null ? text : out.toString();
    }

    /** UTF-8 length as {@code TextEncoder} counts it: a lone surrogate is U+FFFD, 3 bytes. */
    static int utf8Length(String text) {
        int n = 0;
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c < 0x80) n += 1;
            else if (c < 0x800) n += 2;
            else if (Character.isHighSurrogate(c) && i + 1 < text.length() && Character.isLowSurrogate(text.charAt(i + 1))) { n += 4; i++; }
            else n += 3;
        }
        return n;
    }

    /** JavaScript {@code String.prototype.trim}: white space and line terminators, which is not what {@code String.strip} removes. */
    static String jsTrim(String text) {
        int start = 0, end = text.length();
        while (start < end && jsSpace(text.charAt(start))) start++;
        while (end > start && jsSpace(text.charAt(end - 1))) end--;
        return text.substring(start, end);
    }

    private static boolean jsSpace(char c) {
        return (c >= 0x09 && c <= 0x0d) || c == 0x20 || c == 0xa0 || c == 0x1680 || (c >= 0x2000 && c <= 0x200a)
            || c == 0x2028 || c == 0x2029 || c == 0x202f || c == 0x205f || c == 0x3000 || c == 0xfeff;
    }

    private static JSONObject copy(JSONObject in) {
        JSONObject out = new JSONObject();
        for (Iterator<String> keys = in.keys(); keys.hasNext();) { String key = keys.next(); put(out, key, in.opt(key)); }
        return out;
    }

    private static void put(JSONObject target, String key, Object value) {
        try { target.put(key, value); } catch (JSONException e) { throw new IllegalStateException(e); }
    }
}
