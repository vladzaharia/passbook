package im.plrs.passbook.reader;

/**
 * What the built-in reader should read, and how the scan control looks, from the page's start/stop, the operator's
 * Pause NFC button and the device mode. No Android types, so a table test covers every combination.
 */
final class ScanReadPlan {
    private boolean armed = true;
    private boolean vasOn = true;
    private boolean tagOn;
    /** A v2 {@code start} that asked for tag reads: continuous built-in tag reads are allowed until a stop (finding 3). */
    private boolean optedIn;

    /** A new page handshake: nothing armed, nothing opted in. */
    void hello() { armed = false; vasOn = true; tagOn = false; optedIn = false; }

    /** The page was reset (navigation or sign-out): formats and opt-in clear; armed stays as the operator left it. */
    void reset() { vasOn = true; tagOn = false; optedIn = false; }

    /** v2 start/stop name the formats to read; without them (and on v1) they mean wallet-vas, as before. */
    void startStop(boolean start, int version, boolean hasFormats, boolean vas, boolean tags) {
        if (version != 2 || !hasFormats) {
            armed = start; vasOn = true; tagOn = false;
            if (version == 2) optedIn = start;
            return;
        }
        if (start) { armed = true; vasOn = vas; tagOn = tags; optedIn = true; }
        else {
            vasOn &= !vas; tagOn &= !tags; armed = vasOn || tagOn;
            if (tags || !armed) optedIn = false;
        }
    }

    /** The Pause NFC / Start NFC button. */
    void toggleArmed() { armed = !armed; }

    boolean armed() { return armed; }

    /** Customer displays and monitors keep card emulation; the kiosk stays exactly as it was before continuous reads. */
    static boolean deviceScans(String deviceType) { return !"customer".equals(deviceType) && !"monitor".equals(deviceType) && !"kiosk".equals(deviceType); }

    boolean vas() { return armed && vasOn; }

    boolean tags(boolean oneShot, int version, String deviceType) {
        return (armed && tagOn) || oneShot || (version == 2 && optedIn && armed && deviceScans(deviceType));
    }

    /** Stray-card error notices show only while reading was asked for. */
    boolean noticesErrors(boolean oneShot) { return armed || oneShot; }

    boolean readerWanted(boolean foreground, boolean ready, boolean configuring, boolean oneShot, int version, String deviceType) {
        return foreground && ready && !configuring && (vas() || tags(oneShot, version, deviceType));
    }

    String label() { return armed ? "Pause NFC" : "Start NFC"; }

    String idle(boolean ready, boolean configuring, boolean reading) {
        return !ready ? "Waiting for verifier connection" : !armed || configuring ? "NFC paused"
            : reading ? "Barcode ready · NFC capture unverified" : "NFC unavailable · barcode ready";
    }
}
