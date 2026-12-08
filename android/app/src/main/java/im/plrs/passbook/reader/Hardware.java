package im.plrs.passbook.reader;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Pure mapping from what the OS reported to the bridge's `hardware` array. No Android types, so it
 * is unit-testable. Ids are positional or OS-assigned small numbers, never serials or MACs.
 */
final class Hardware {
    static final int MAX_ENTRIES = 16;
    static final int MAX_ID = 64;
    static final int MAX_NAME = 80;
    static final int MAX_REASON = 120;
    private static final String[] SCANNER_WORDS = {"scanner", "barcode", "scan", "honeywell", "zebra",
        "symbol", "datalogic", "urovo", "newland", "sunmi", "chainway"};

    /**
     * A vendor scanner service with a broadcast-intent output. {@code verified} means the action, extra and
     * package name are all confirmed in the vendor's published documentation; others stay off unless
     * {@link ReaderConfig#unverifiedScanners()} is set. {@code manufacturers} (lowercase prefixes of
     * {@code Build.MANUFACTURER}) detect an engine that is part of the firmware and has no package to find.
     * {@code typeExtra} names the symbology extra and {@code bytesExtra} the raw-bytes extra, when the vendor sends
     * them. {@code keycodes} are the vendor's scan-trigger keys, consumed while the engine is in use.
     */
    record Vendor(String name, List<String> packages, String action, String extra, boolean verified,
                  List<String> manufacturers, List<String> categories, String typeExtra, String bytesExtra,
                  Set<Integer> keycodes) {
        Vendor(String name, List<String> packages, String action, String extra, boolean verified) {
            this(name, packages, action, extra, verified, List.of(), List.of(), null, null, Set.of());
        }
    }

    /** A broadcast-intent scanner counts as a barcode input: the Reader settings action is set, or a vendor scan service is installed (a manufacturer match alone is not enough). */
    static boolean barcodePresent(String barcodeAction, List<Vendor> vendorsPresent, Set<String> installedPackages) {
        if (barcodeAction != null && !barcodeAction.isEmpty()) return true;
        for (Vendor vendor : vendorsPresent) {
            for (String name : vendor.packages()) if (installedPackages.contains(name)) return true;
        }
        return false;
    }

    static final List<Vendor> VENDORS = List.of(
        // Zebra: the action is chosen in the DataWedge profile; the app creates one that uses this action.
        new Vendor("zebra", List.of("com.symbol.datawedge"), "im.plrs.passbook.reader.action.SCAN",
            "com.symbol.datawedge.data_string", true, List.of("zebra", "symbol"), List.of(),
            "com.symbol.datawedge.label_type", null, Set.of(102, 103, 104)),
        // Sunmi: the scanner service must be set to broadcast output; it sends `data` and `source_byte`.
        new Vendor("sunmi", List.of("com.sunmi.scanner"), "com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED", "data", true,
            List.of("sunmi"), List.of(), null, "source_byte", Set.of()),
        // Honeywell: the action is chosen by the app that claims the scanner (needs the DECODE permission); the
        // claim in ScanEngineHandler names this one. Extra names are from the Data Collection Intent API as
        // remembered, not confirmed on a device.
        new Vendor("honeywell", List.of("com.intermec.datacollectionservice", "com.honeywell.decode.service"),
            "im.plrs.passbook.reader.action.HONEYWELL_SCAN", "data", false, List.of("honeywell"), List.of(), "codeId",
            "dataBytes", Set.of()),
        // Urovo and Newland: action and extra are documented; the service package names are not confirmed.
        new Vendor("urovo", List.of("com.ubx.scanner", "com.ubx.datawedge"), "android.intent.ACTION_DECODE_DATA",
            "barcode_string", false, List.of("urovo"), List.of(), "barcode_type", "barcode",
            Set.of(520, 521, 522, 523)),
        new Vendor("newland", List.of("com.nlscan.android.scan", "com.nlscan.scanservice"),
            "nlscan.action.SCANNER_RESULT", "SCAN_BARCODE1", false, List.of("newland"), List.of(), null, null,
            Set.of()),
        // Datalogic: found by manufacturer. The package is unconfirmed (taken from the action prefix); the sender
        // check accepts a system app either way.
        new Vendor("datalogic", List.of("com.datalogic.decodewedge"), "com.datalogic.decodewedge.decode_action",
            "com.datalogic.decode.intentwedge.barcode_string", false, List.of("datalogic"),
            List.of("com.datalogic.decodewedge.decode_category"), "com.datalogic.decode.intentwedge.barcode_type",
            null, Set.of()));

    /** Every service package named in the vendor table. */
    static List<String> vendorPackages() {
        return VENDORS.stream().flatMap(vendor -> vendor.packages().stream()).distinct().toList();
    }

    record Entry(String kind, String id, String name, boolean builtIn, Boolean connected, String state,
                 String facing, String trigger, String reason) {}

    /** An input device as the OS describes it. {@code descriptor} is only matched, never reported. */
    record Input(int id, String name, String descriptor, boolean keyboard, boolean external, boolean virtual,
                 boolean alphabetic) {
        /** An input device that is a full keyboard; a scan engine's key node is not, but still counts as a reader. */
        Input(int id, String name, String descriptor, boolean keyboard, boolean external, boolean virtual) {
            this(id, name, descriptor, keyboard, external, virtual, true);
        }
    }

    private static final String[] INTERNAL_NODES = {"gpio", "keypad", "pmic", "qpnp", "power", "volume", "headset",
        "button", "fingerprint", "touch"};

    /**
     * Before API 34 the OS cannot say whether an input device is external. Be conservative: only a full keyboard
     * with a vendor id that is not a known SoC key node, and not the vendor's own scan engine, counts as attached.
     */
    static boolean externalBeforeApi34(String name, int vendorId, boolean alphabetic, boolean vendorServicePresent) {
        if (!alphabetic || vendorId == 0) return false;
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        for (String node : INTERNAL_NODES) if (lower.contains(node)) return false;
        return !(vendorServicePresent && scannerLike(name, ""));
    }

    /** A stable id for one input device: its descriptor hashed with a per-install salt, never the descriptor itself. */
    static int stableId(String descriptor, String salt) {
        try {
            byte[] digest = java.security.MessageDigest.getInstance("SHA-256")
                .digest((salt + "|" + descriptor).getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return ((digest[0] & 0x7f) << 24) | ((digest[1] & 0xff) << 16) | ((digest[2] & 0xff) << 8) | (digest[3] & 0xff);
        } catch (java.security.NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }

    record Snapshot(List<String> cameraFacings, String cameraPermission, boolean nfcSupported, boolean nfcEnabled,
                    boolean nfcReading, List<Input> inputs, Set<String> installedPackages, List<String> usbNames,
                    List<String> bluetoothNames, boolean vibrator, boolean speaker) {}

    private Hardware() {}

    /** Actions and categories one receiver registers. DataWedge-style senders may add the DEFAULT category. */
    record Registration(List<String> actions, List<String> categories) {}

    static Registration registration(String configuredAction, List<Vendor> vendors) {
        List<String> actions = new ArrayList<>();
        if (configuredAction != null && !configuredAction.isEmpty()) actions.add(configuredAction);
        List<String> categories = new ArrayList<>(List.of("android.intent.category.DEFAULT"));
        for (Vendor vendor : vendors) {
            if (!actions.contains(vendor.action())) actions.add(vendor.action());
            for (String category : vendor.categories()) if (!categories.contains(category)) categories.add(category);
        }
        return new Registration(actions, categories);
    }

    /** Same bounds as keyboard input: 1 to 2048 characters, no control characters. */
    static boolean validBarcode(String value) {
        return value != null && !value.isEmpty() && value.length() <= 2048 && value.codePoints().noneMatch(c -> Character.isISOControl(c) || Character.getType(c) == Character.FORMAT
            || c == 0x2028 || c == 0x2029 || c == 0xFFFD);
    }

    /** Vendors whose scanner service is installed. */
    static List<Vendor> present(Set<String> installed) { return present(installed, "", true); }

    /** Vendors whose service is installed or whose maker built this device; unverified ones only when allowed. */
    static List<Vendor> present(Set<String> installed, String manufacturer, boolean allowUnverified) {
        String maker = manufacturer == null ? "" : manufacturer.toLowerCase(Locale.ROOT);
        List<Vendor> out = new ArrayList<>();
        for (Vendor vendor : VENDORS) {
            if (!vendor.verified() && !allowUnverified) continue;
            boolean found = vendor.manufacturers().stream().anyMatch(maker::startsWith);
            for (String pkg : vendor.packages()) found |= installed.contains(pkg);
            if (found) out.add(vendor);
        }
        return out;
    }

    static boolean scannerLike(String name, String descriptor) {
        String text = ((name == null ? "" : name) + " " + (descriptor == null ? "" : descriptor)).toLowerCase(Locale.ROOT);
        for (String word : SCANNER_WORDS) if (text.contains(word)) return true;
        return false;
    }

    static List<Entry> build(Snapshot s) {
        List<Entry> out = new ArrayList<>();
        boolean builtInReader = false;
        for (Input input : s.inputs()) {
            if (input.keyboard() && !input.external() && !input.virtual() && scannerLike(input.name(), input.descriptor())) {
                out.add(entry("barcode", "input-" + input.id(), input.name(), true, true, "ready", null, "unknown", null));
                builtInReader = true;
            }
        }
        List<Vendor> vendors = present(s.installedPackages());
        // An input device and the vendor service are usually the same reader; list it once.
        if (!builtInReader && !vendors.isEmpty()) {
            out.add(entry("barcode", "vendor-" + vendors.get(0).name(), null, true, true, "ready", null, "unknown", null));
        }
        if (s.nfcSupported()) {
            out.add(!s.nfcEnabled()
                ? entry("nfc", "nfc", null, true, true, "off", null, null, "NFC is off in Settings")
                : entry("nfc", "nfc", null, true, true, s.nfcReading() ? "active" : "ready", null, null, null));
        }
        for (int i = 0; i < s.cameraFacings().size(); i++) {
            out.add(camera(i, s.cameraFacings().get(i), s.cameraPermission()));
        }
        for (Input input : s.inputs()) {
            if (input.keyboard() && input.alphabetic() && input.external() && !input.virtual()) {
                out.add(entry("keyboard", "input-" + input.id(), input.name(), false, true, "ready", null, null, null));
            }
        }
        for (int i = 0; i < s.usbNames().size(); i++) {
            out.add(entry("usb", "usb-" + i, s.usbNames().get(i), false, true, "ready", null, null, null));
        }
        for (int i = 0; i < s.bluetoothNames().size(); i++) {
            out.add(entry("bluetooth", "bt-" + i, s.bluetoothNames().get(i), false, null, "ready", null, null, null));
        }
        if (s.vibrator()) out.add(entry("haptics", "haptics", null, true, true, "ready", null, null, null));
        if (s.speaker()) out.add(entry("speaker", "speaker", null, true, true, "ready", null, null, null));
        return out.size() > MAX_ENTRIES ? new ArrayList<>(out.subList(0, MAX_ENTRIES)) : out;
    }

    private static Entry camera(int index, String facing, String permission) {
        String state = switch (permission) {
            case "granted" -> "ready";
            case "restricted", "unavailable" -> "unavailable";
            default -> "needs-permission";
        };
        String reason = state.equals("unavailable") ? "Camera is blocked or unavailable" : null;
        return entry("camera", "camera-" + index, null, !facing.equals("external"), true, state, facing, null, reason);
    }

    private static Entry entry(String kind, String id, String name, boolean builtIn, Boolean connected,
                               String state, String facing, String trigger, String reason) {
        return new Entry(kind, cut(id, MAX_ID), name == null || name.isBlank() ? null : cut(name.trim(), MAX_NAME),
            builtIn, connected, state, facing, trigger, reason == null ? null : cut(reason, MAX_REASON));
    }

    private static String cut(String value, int max) {
        if (value.length() <= max) return value;
        // Do not split a surrogate pair.
        return value.substring(0, Character.isHighSurrogate(value.charAt(max - 1)) ? max - 1 : max);
    }
}
