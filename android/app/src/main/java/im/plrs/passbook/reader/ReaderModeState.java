package im.plrs.passbook.reader;

/**
 * When built-in NFC reader mode should be on: the whole resumed life of the activity, except while an external
 * transport (USB or BLE) writes or keys, or when the page switched NFC off. No Android types.
 */
final class ReaderModeState {
    /** The page's {@code inputs.nfc}: {@code UNKNOWN} until an older or newer page says; it behaves as {@code AUTO}. */
    enum Switch { AUTO, OFF, UNKNOWN }

    private boolean resumed;
    private boolean externalWrite;
    private Switch nfcSwitch = Switch.UNKNOWN;

    void resumed(boolean value) { resumed = value; }
    void externalWrite(boolean value) { externalWrite = value; }
    void nfcSwitch(Switch value) { nfcSwitch = value == null ? Switch.UNKNOWN : value; }

    boolean resumed() { return resumed; }
    boolean externalWrite() { return externalWrite; }
    Switch nfcSwitch() { return nfcSwitch; }

    /** {@code available}: built-in NFC exists and is on. */
    boolean readerModeOn(boolean available) {
        return available && resumed && !externalWrite && nfcSwitch != Switch.OFF;
    }
}
