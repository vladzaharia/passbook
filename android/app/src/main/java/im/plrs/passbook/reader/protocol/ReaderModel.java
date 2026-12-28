package im.plrs.passbook.reader.protocol;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** What the shell knows about a reader from its USB descriptors and firmware string. Pure. */
public final class ReaderModel {
    /** ACS vendor id. Product ids are not listed in the design (gap G5): the model comes from the product name. */
    public static final int ACS_VENDOR_ID = 0x072F;
    /** Escape that returns the firmware version: {@code E0 00 00 18 00}. */
    public static final byte[] FIRMWARE_ESCAPE = {(byte) 0xE0, 0x00, 0x00, 0x18, 0x00};
    /** ACS documents the {@code FF 00 00 00} pass-through from ACR1555U firmware 1.3.1. */
    private static final int[] ACR1555U_PASS_THROUGH_FLOOR = {1, 3, 1};
    private static final Pattern VERSION = Pattern.compile("(\\d{1,4})\\.(\\d{1,4})\\.(\\d{1,4})");

    private ReaderModel() {}

    /**
     * Whether an ACS device is a contactless reader we serve. Product ids are unknown (G5), so this is by product name:
     * ACR1555, ACR1552, ACR1252 and ACR122. Contact-card readers and tokens from the same vendor are not claimed.
     */
    public static boolean isKnownProduct(String productName) {
        String name = productName == null ? "" : productName.toUpperCase(Locale.ROOT);
        return name.contains("ACR1555") || name.contains("ACR1552") || name.contains("ACR1252") || name.contains("ACR122");
    }

    /** The contract's {@code model}: "acr1555u", "acr1552u", else "ccid". */
    public static String model(String productName) {
        String name = productName == null ? "" : productName.toUpperCase(Locale.ROOT);
        if (name.contains("ACR1555")) return "acr1555u";
        if (name.contains("ACR1552")) return "acr1552u";
        return "ccid";
    }

    /** {@code r-} plus 8 hex of SHA-256(install salt, serial): never a serial. */
    public static String readerId(byte[] salt, String serial) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            digest.update(salt);
            byte[] hash = digest.digest(serial.getBytes(StandardCharsets.UTF_8));
            StringBuilder id = new StringBuilder("r-");
            for (int i = 0; i < 4; i++) id.append(String.format(Locale.ROOT, "%02x", hash[i]));
            return id.toString();
        } catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException(impossible); }
    }

    /** Model plus the last 4 characters of the serial: the one serial fragment kept. Printable ASCII only. */
    public static String label(String model, String serial) {
        String tail = serial == null ? "" : serial.replaceAll("[^\\x21-\\x7E]", "");
        if (tail.length() > 4) tail = tail.substring(tail.length() - 4);
        String name = model.equals("ccid") ? "Reader" : model.toUpperCase(Locale.ROOT);
        return tail.isEmpty() ? name : name + " " + tail;
    }

    /** The firmware escape's answer ({@code E1 00 00 00 len text}) as printable ASCII of at most 32 characters; null when it is not one. */
    public static String firmware(byte[] answer) {
        if (answer == null || answer.length < 6 || (answer[0] & 0xFF) != 0xE1) return null;
        int length = Math.min(answer[4] & 0xFF, answer.length - 5);
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < length && text.length() < 32; i++) {
            int c = answer[5 + i] & 0xFF;
            if (c >= 0x20 && c <= 0x7E) text.append((char) c);
        }
        String result = text.toString().trim();
        return result.isEmpty() ? null : result;
    }

    /** Type 2 uses the normal CCID page reads. This grants no pass-through or extra file access. */
    public static List<String> recordReads(String model, String state, boolean requested) {
        return requested && "acr1555u".equals(model) && ("ready".equals(state) || "card".equals(state))
            ? List.of("tagReadRecord") : List.of();
    }

    /** True only for an ACR1555U at or above the documented floor. The ACR1552U floor is unrecorded (G9), so it is false. */
    public static boolean passThrough(String model, String firmware) {
        if (!model.equals("acr1555u") || firmware == null) return false;
        Matcher found = VERSION.matcher(firmware);
        if (!found.find()) return false;
        for (int i = 0; i < 3; i++) {
            int have = Integer.parseInt(found.group(i + 1)), want = ACR1555U_PASS_THROUGH_FLOOR[i];
            if (have != want) return have > want;
        }
        return true;
    }
}
