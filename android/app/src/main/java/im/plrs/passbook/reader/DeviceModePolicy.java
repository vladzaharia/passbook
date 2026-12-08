package im.plrs.passbook.reader;

import java.util.List;
import java.util.Set;

/**
 * The per-type rules of {@code native-device-policy.ts}, keyed on the stored device type. Pure. A drift test reads the
 * contract file, so a new op or profile there fails the build here instead of being silently denied or allowed.
 */
final class DeviceModePolicy {
    private DeviceModePolicy() {}

    /** {@code LOCKED_PROFILE_ALLOWED_OPS}: an entry is {@code op} or {@code op:intent}. Default deny. */
    static final Set<String> LOCKED_ALLOWED_OPS = Set.of(
        "hello", "start", "stop", "result", "haptic", "scanAck", "revise", "dropped", "nfcRead", "tagRead", "tagCancel",
        "crashReportsAck", "deviceMode", "readerDiscover", "readerPair", "readerForget", "readerMode", "readerCardDone",
        "readerArm:read", "tagSession:read", "tagSessionEnd", "brightness");

    /** {@code DEVICE_MODE_TEARDOWN}: on every type change and main-frame reload, before the profile applies. Never wipes. */
    static final List<String> TEARDOWN = List.of("disarmScan", "endNfcSession", "stopReaders", "dismissHelpAlert",
        "dismissAuthSheet", "closeSecondaryWebViews", "dropKeepAwake", "restoreBrightness");

    /** {@code DEVICE_MODE_RELEASE_WIPE}: only on release or a lost credential. */
    static final List<String> RELEASE_WIPE = List.of("wipeCookie", "wipeWebsiteData", "wipePushToken", "wipeOfflineQueue",
        "wipeCachedRosters");

    static final List<String> TYPES = List.of("scanner", "operator", "customer", "kiosk", "monitor");

    enum Awake { ARMED, FOREGROUND, ALWAYS }

    /** A profile. {@code locks}: the shell enters the lock (type customer, monitor, kiosk). Staff types leave it. */
    record Profile(String type, boolean locks, Awake awake, boolean barsHidden, boolean secondariesOff, boolean scanOnly) {
        boolean allows(String op, Object intent) { return isOpAllowed(this, op, intent); }
    }

    private static final Profile SCANNER = new Profile("scanner", false, Awake.ARMED, false, false, false);
    private static final Profile OPERATOR = new Profile("operator", false, Awake.FOREGROUND, false, false, false);

    static boolean known(String type) { return type != null && TYPES.contains(type); }

    /**
     * No stored type (null) is an unmanaged device: the scanner profile, which never owns the backlight. Any other unknown
     * type locks as a kiosk: a newer server's type must not unlock a device that was locked.
     */
    static Profile of(String type) {
        if (type == null) return SCANNER;
        if ("scanner".equals(type)) return SCANNER;
        if ("operator".equals(type)) return OPERATOR;
        String name = known(type) ? type : "kiosk";
        return new Profile(name, true, Awake.ALWAYS, true, true, true);
    }

    /**
     * Whether the profile lets the page send this op. A {@code tagSession} with no intent counts as {@code read}. An op
     * with an intent matches {@code op:intent}; a non-string intent is refused, so it cannot be used to slip past.
     */
    static boolean isOpAllowed(Profile profile, String op, Object intent) {
        // The backlight is page-owned only on the locking types; staff types refuse it although they allow every other op.
        if ("brightness".equals(op) && !profile.locks()) return false;
        if (!profile.locks()) return true;
        if (op == null || op.isEmpty()) return false;
        if (intent != null && !(intent instanceof String)) return false;
        if ("tagSession".equals(op)) return LOCKED_ALLOWED_OPS.contains("tagSession:" + (intent == null ? "read" : intent));
        if (intent != null) return LOCKED_ALLOWED_OPS.contains(op + ":" + intent);
        return LOCKED_ALLOWED_OPS.contains(op);
    }
}
