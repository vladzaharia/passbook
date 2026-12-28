package im.plrs.passbook.reader.protocol;

import java.util.Base64;
import java.util.HashSet;
import java.util.Set;
import java.util.regex.Pattern;

/** One NDEF message. Capture checks framing and compact v1 structure, leaving trust to the verifier. */
public record Type2Capture(String state, String bytes) {
    private static final Pattern LINK = Pattern.compile("https://passbook[.]mobile/t/[A-Za-z0-9_-]{22}");

    static boolean isLink(NdefReader.Ndef first) {
        return first.type().equals("U") && LINK.matcher(first.value()).matches();
    }

    private static Type2Capture result(String state) { return new Type2Capture(state, null); }

    static Type2Capture read(byte[] message) {
        if (message.length == 0) return result("absent");
        int first = message[0] & 255;
        if ((first & 0x80) == 0 || (first & 0x20) != 0) return result("malformed");
        if (first != 0x91 && first != 0xd1)
            return result((first & 0x40) != 0 && (first & 7) != 5 ? "absent" : "unsupported");
        if (message.length < 4) return result("truncated");
        int end = 3 + (message[1] & 255) + (message[2] & 255);
        if (end > message.length) return result("truncated");
        if (first == 0xd1) return result(end == message.length ? "absent" : "malformed");
        if (message[1] != 1 || message[3] != 0x55 || message[2] == 0) return result("unsupported");
        if (message.length < end + 3) return result("truncated");
        if (message[end] == 0x15) return result("duplicate");
        if (message[end] != 0x55 || message[end + 1] != 0) return result("unsupported");
        int start = end + 3;
        int length = message[end + 2] & 255;
        if (message.length < start + length || length == 0) return result("truncated");
        if (message.length > start + length) return result("duplicate");
        if (message[start] != 0x11) return result("unsupported");
        if (!valid(message, start, length)) return result("malformed");
        byte[] payload = java.util.Arrays.copyOfRange(message, start, message.length);
        return new Type2Capture("present", Base64.getUrlEncoder().withoutPadding().encodeToString(payload));
    }

    private static boolean valid(byte[] message, int start, int length) {
        if (length < 88) return false;
        int count = (message[start + 2] & 255) + 1;
        if (count > 8 || length != 81 + count * 7) return false;
        int ttl = message[start + 6] & 255;
        Set<Integer> aliases = new HashSet<>();
        long previous = -1;
        for (int i = 0; i < count; i++) {
            int at = start + 17 + 7 * i;
            int catalog = message[at] & 255;
            int product = (message[at + 1] & 255) << 8 | (message[at + 2] & 255);
            int unit = (message[at + 3] & 255) << 8 | (message[at + 4] & 255);
            int duration = message[at + 6] & 255;
            if (duration == 0 || (message[at + 5] & 255) + duration > ttl) return false;
            long position = ((long) catalog << 32) | ((long) product << 16) | unit;
            if (position <= previous || !aliases.add((catalog << 16) | unit)) return false;
            previous = position;
        }
        return true;
    }
}
