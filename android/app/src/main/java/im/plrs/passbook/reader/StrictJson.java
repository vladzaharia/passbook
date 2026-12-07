package im.plrs.passbook.reader;

/**
 * RFC 8259 syntax check, so the lenient org.json parser only ever sees what JavaScript's {@code JSON.parse} also accepts.
 * It also owns duplicate keys: the last value wins, as in JS and the platform org.json, whereas JSON-java (the unit-test
 * parser) throws. {@link #normalize} drops the earlier members, so every parser sees one key once.
 */
final class StrictJson {
    private final String s;
    private int i;
    /** Half-open spans {@code [start, end)} of earlier duplicate members, in the order found. */
    private final java.util.List<int[]> drops = new java.util.ArrayList<>();

    private StrictJson(String s) { this.s = s; }

    static boolean isStrict(String text) {
        return normalize(text) != null;
    }

    /** {@code text} with every earlier duplicate object member removed (last wins), or null when it is not strict JSON. */
    static String normalize(String text) {
        if (text == null) return null;
        StrictJson p = new StrictJson(text);
        p.space();
        if (!p.value(0)) return null;
        p.space();
        if (p.i != text.length()) return null;
        if (p.drops.isEmpty()) return text;
        p.drops.sort((a, b) -> Integer.compare(a[0], b[0]));
        StringBuilder out = new StringBuilder(text.length());
        int at = 0;
        for (int[] span : p.drops) {
            if (span[0] < at) continue; // inside a member already dropped
            out.append(text, at, span[0]);
            at = span[1];
        }
        return out.append(text, at, text.length()).toString();
    }

    private void space() {
        while (i < s.length() && (s.charAt(i) == ' ' || s.charAt(i) == '\t' || s.charAt(i) == '\n' || s.charAt(i) == '\r')) i++;
    }

    private boolean value(int depth) {
        if (depth > 64 || i >= s.length()) return false;
        char c = s.charAt(i);
        if (c == '{') return object(depth);
        if (c == '[') return array(depth);
        if (c == '"') return string();
        if (c == '-' || (c >= '0' && c <= '9')) return number();
        return literal("true") || literal("false") || literal("null");
    }

    private boolean literal(String word) {
        if (!s.startsWith(word, i)) return false;
        i += word.length();
        return true;
    }

    private boolean object(int depth) {
        i++;
        space();
        if (peek('}')) return true;
        java.util.List<Integer> starts = new java.util.ArrayList<>();
        java.util.List<String> keys = new java.util.ArrayList<>();
        while (true) {
            space();
            int start = i;
            if (!string()) return false;
            starts.add(start);
            keys.add(decode(s.substring(start + 1, i - 1)));
            space();
            if (!peek(':')) return false;
            space();
            if (!value(depth + 1)) return false;
            space();
            if (peek('}')) { markDuplicates(starts, keys); return true; }
            if (!peek(',')) return false;
        }
    }

    /** A member whose key comes again later is dropped, from its key to the start of the next member. */
    private void markDuplicates(java.util.List<Integer> starts, java.util.List<String> keys) {
        java.util.Map<String, Integer> last = new java.util.HashMap<>();
        for (int k = 0; k < keys.size(); k++) last.put(keys.get(k), k);
        for (int k = 0; k < keys.size() - 1; k++) {
            if (last.get(keys.get(k)) != k) drops.add(new int[] {starts.get(k), starts.get(k + 1)});
        }
    }

    /** The key's text with its escapes resolved (already checked to be well formed). */
    private static String decode(String raw) {
        if (raw.indexOf('\\') < 0) return raw;
        StringBuilder out = new StringBuilder(raw.length());
        for (int k = 0; k < raw.length(); k++) {
            char c = raw.charAt(k);
            if (c != '\\') { out.append(c); continue; }
            char e = raw.charAt(++k);
            switch (e) {
                case 'b' -> out.append('\b');
                case 'f' -> out.append('\f');
                case 'n' -> out.append('\n');
                case 'r' -> out.append('\r');
                case 't' -> out.append('\t');
                case 'u' -> { out.append((char) Integer.parseInt(raw.substring(k + 1, k + 5), 16)); k += 4; }
                default -> out.append(e);
            }
        }
        return out.toString();
    }

    private boolean array(int depth) {
        i++;
        space();
        if (peek(']')) return true;
        while (true) {
            space();
            if (!value(depth + 1)) return false;
            space();
            if (peek(']')) return true;
            if (!peek(',')) return false;
        }
    }

    private boolean peek(char c) {
        if (i < s.length() && s.charAt(i) == c) { i++; return true; }
        return false;
    }

    private boolean string() {
        if (!peek('"')) return false;
        while (i < s.length()) {
            char c = s.charAt(i++);
            if (c == '"') return true;
            if (c < 0x20) return false;
            if (c == '\\') {
                if (i >= s.length()) return false;
                char e = s.charAt(i++);
                if (e == 'u') {
                    for (int k = 0; k < 4; k++) if (i >= s.length() || "0123456789abcdefABCDEF".indexOf(s.charAt(i++)) < 0) return false;
                } else if ("\"\\/bfnrt".indexOf(e) < 0) return false;
            }
        }
        return false;
    }

    private boolean number() {
        peek('-');
        if (peek('0')) { /* no leading zeros */ }
        else if (!digits()) return false;
        if (peek('.') && !digits()) return false;
        if (peek('e') || peek('E')) {
            if (!peek('+')) peek('-');
            if (!digits()) return false;
        }
        return true;
    }

    private boolean digits() {
        int start = i;
        while (i < s.length() && s.charAt(i) >= '0' && s.charAt(i) <= '9') i++;
        return i > start;
    }
}
