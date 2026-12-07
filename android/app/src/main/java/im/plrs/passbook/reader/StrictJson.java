package im.plrs.passbook.reader;

/** RFC 8259 syntax check, so the lenient org.json parser only ever sees what JavaScript's {@code JSON.parse} also accepts. */
final class StrictJson {
    private final String s;
    private int i;

    private StrictJson(String s) { this.s = s; }

    static boolean isStrict(String text) {
        if (text == null) return false;
        StrictJson p = new StrictJson(text);
        p.space();
        if (!p.value(0)) return false;
        p.space();
        return p.i == text.length();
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
        while (true) {
            space();
            if (!string()) return false;
            space();
            if (!peek(':')) return false;
            space();
            if (!value(depth + 1)) return false;
            space();
            if (peek('}')) return true;
            if (!peek(',')) return false;
        }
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
