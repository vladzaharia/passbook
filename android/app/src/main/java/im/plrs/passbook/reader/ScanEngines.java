package im.plrs.passbook.reader;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Pure reading of a vendor engine's broadcast: the extras become one barcode value and a symbology name. No Android
 * types, so the recorded fixtures replay in JVM tests. The scan event the page gets has no symbology field (the
 * contract is frozen), so the symbology only reaches the log.
 */
final class ScanEngines {
    /** One read: the engine's name, the cleaned value, and a symbology name or null when it is unknown. */
    record Read(String engine, String value, String symbology) {}

    private static final Pattern AIM_PREFIX = Pattern.compile("^\\][A-Za-z][0-9A-Za-z]");
    /** Longest names first: "upce" must not match "upca", "code128" not "code1". */
    private static final String[][] SYMBOLOGIES = {
        {"qr", "qr"}, {"pdf417", "pdf417"}, {"datamatrix", "datamatrix"}, {"aztec", "aztec"},
        {"code128", "code128"}, {"code39", "code39"}, {"code93", "code93"}, {"ean13", "ean13"}, {"ean8", "ean8"},
        {"upca", "upca"}, {"upce", "upce"}, {"codabar", "codabar"}, {"i2of5", "itf"}, {"itf", "itf"},
        {"interleaved", "itf"}};

    private ScanEngines() {}

    /** The read in {@code extras} (a bundle copied to a map), or null when it holds no usable value. */
    static Read parse(Hardware.Vendor vendor, Map<String, Object> extras) {
        Object raw = extras.get(vendor.extra());
        String text = raw instanceof String s ? s : null;
        if (text == null && vendor.bytesExtra() != null && extras.get(vendor.bytesExtra()) instanceof byte[] bytes) {
            if (bytes.length > 8192) return null;
            text = new String(bytes, StandardCharsets.UTF_8);
            if (text.indexOf('\uFFFD') >= 0) return null;
        }
        String value = clean(text);
        if (!Hardware.validBarcode(value)) return null;
        return new Read(vendor.name(), value, symbology(vendor, vendor.typeExtra() == null ? null : extras.get(vendor.typeExtra())));
    }

    /** Trailing CR and LF and a leading AIM identifier (`]` letter modifier) are not part of the code. */
    static String clean(String text) {
        if (text == null) return null;
        int end = text.length();
        while (end > 0 && (text.charAt(end - 1) == '\r' || text.charAt(end - 1) == '\n')) end--;
        String value = text.substring(0, end);
        return AIM_PREFIX.matcher(value).find() ? value.substring(3) : value;
    }

    /** A stable lowercase name, or null: strings are matched by name, Honeywell's one-character code id by table. */
    static String symbology(Hardware.Vendor vendor, Object type) {
        if (type instanceof Character || (type instanceof String s && s.length() == 1 && vendor.name().equals("honeywell"))) {
            return switch (String.valueOf(type)) {
                case "j" -> "code128"; case "s" -> "qr"; case "r" -> "pdf417"; case "w" -> "datamatrix";
                case "z" -> "aztec"; case "b" -> "code39"; default -> null;
            };
        }
        if (!(type instanceof String name)) return null;
        String key = name.toLowerCase(Locale.ROOT).replace("label-type-", "").replaceAll("[^a-z0-9]", "");
        key = key.replace("qrcode", "qr").replace("microqr", "qr");
        for (String[] pair : SYMBOLOGIES) if (key.contains(pair[0])) return pair[1];
        return null;
    }

    /** True for a trigger key of a vendor that is in use: it is consumed and never reaches the page as typing. */
    static boolean consumesKey(Iterable<Hardware.Vendor> present, int keyCode) {
        for (Hardware.Vendor vendor : present) if (vendor.keycodes().contains(keyCode)) return true;
        return false;
    }
}
