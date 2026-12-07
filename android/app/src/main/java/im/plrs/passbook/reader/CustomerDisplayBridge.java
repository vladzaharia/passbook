package im.plrs.passbook.reader;

import java.nio.charset.StandardCharsets;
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

    private CustomerDisplayBridge() { }

    /** The level in a page's hello ({@code DisplayPageHelloSchema}): an integer 1 to 9, else absent (null). Unknown keys are ignored. */
    static Integer helloLevel(String json) {
        if (json == null || json.getBytes(StandardCharsets.UTF_8).length > MAX_HELLO_BYTES) return null;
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
        if (raw == null || raw.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) return null;
        JSONObject in = parseObject(raw);
        if (in == null) return null;
        if (!(in.opt("status") instanceof String status) || !STATUSES.contains(status)) return null;
        Long revision = integer(in.opt("revision"));
        if (revision == null || revision < 0 || !validBranding(in.opt("branding"))) return null;
        if (in.has("sound") && !(in.opt("sound") instanceof Boolean)) return null;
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
     * The level a role page's hello gave, for the document that is on screen. A hello from the document being left, which can
     * arrive after the next navigation started, is ignored; the level is forgotten again when the new document commits.
     * {@link #generation()} changes on each navigation so a read begun on the old document can be told from a current one.
     */
    static final class HelloState {
        private Integer level;
        private boolean committed;
        private int generation;

        void started() { level = null; committed = false; generation++; }
        void didCommit() { level = null; committed = true; generation++; }
        void hello(String json) { if (committed) level = helloLevel(json); }
        Integer level() { return level; }
        int generation() { return generation; }
        boolean committed() { return committed; }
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
        Object panel = view.opt("panel");
        if (!(panel == JSONObject.NULL || panel instanceof JSONObject) || !validLines(view.opt("lines"))) return false;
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
        for (int i = 0; i < chips.length(); i++) if (!(chips.opt(i) instanceof JSONObject)) return false;
        return true;
    }

    private static boolean validLines(Object value) {
        if (!(value instanceof JSONArray lines) || lines.length() > 2) return false;
        for (int i = 0; i < lines.length(); i++) {
            if (!(lines.opt(i) instanceof JSONObject line) || line.length() != 2 || text(line.opt("icon"), 1, 64) == null || text(line.opt("text"), 0, 40) == null) return false;
        }
        return true;
    }

    /** {@code PlainLineSchema(10)}: trimmed, 1 to 10 characters, no controls, line separators or bidi marks. */
    private static boolean validLane(Object value) {
        if (!(value instanceof String raw)) return false;
        String lane = raw.strip();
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
        String trimmed = name.strip();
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

    /** A JSON integer: not a boolean, and no fraction ({@code 2.0} is 2, as in JavaScript; {@code 2.5} is not one). */
    private static Long integer(Object value) {
        if (!(value instanceof Number number)) return null;
        double d = number.doubleValue();
        if (d != Math.rint(d) || Math.abs(d) >= 1e15) return null;
        return (long) d;
    }

    /** One JSON object and nothing after it, or null. */
    private static JSONObject parseObject(String text) {
        String trimmed = text.trim();
        if (!trimmed.startsWith("{")) return null;
        try {
            JSONTokener tokener = new JSONTokener(trimmed);
            Object value = tokener.nextValue();
            if (!(value instanceof JSONObject object) || tokener.nextClean() != 0) return null;
            return object;
        } catch (JSONException e) {
            return null;
        }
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
