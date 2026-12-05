package im.plrs.passbook.reader;

/** Pure rules around the OS lock: what support to report, and when the screen-pinning prompt may show (review-a10 L4, L10). */
final class LockPolicy {
    private boolean asked;
    private boolean probeRefused;

    /** The app came to the foreground: the pinning prompt may show once more. */
    void foreground() { asked = false; }

    /** True once per foreground; false while the prompt already showed (or is still on screen). */
    boolean mayPrompt() {
        if (asked) return false;
        asked = true;
        return true;
    }

    /** {@code startLockTask()} threw: this device cannot lock. */
    void probeRefused() { probeRefused = true; }

    /**
     * {@code auto}: device policy permits the lock. {@code manual}: screen pinning is on, or its setting cannot be read
     * (hidden key, missing on some builds) and {@code startLockTask()} has not been refused. Else {@code none}.
     * @param pinSetting {@code lock_to_app_enabled}, or null when the key is missing
     */
    String support(boolean permitted, Integer pinSetting) {
        if (permitted) return "auto";
        if (pinSetting == null) return probeRefused ? "none" : "manual";
        return pinSetting != 0 ? "manual" : "none";
    }
}
