package im.plrs.passbook.reader;

import im.plrs.passbook.reader.DeviceModePolicy.Profile;
import im.plrs.passbook.reader.DeviceModeRead.Identity;

/**
 * Decides the device mode from the shell's own authenticated read, never from the page (NX0d). Pure: every effect goes
 * through {@link Host}, every persisted fact through {@link Store}, so the order of steps is unit-tested.
 *
 * <p>Release order (review-i8 M1): teardown, blank the page, wipe, clear the identity, end the lock, load /scan. A kill part
 * way relaunches locked with the identity still set and reads the 401 again. A wipe that fails stops the release there.
 */
final class DeviceModeController {
    interface Host {
        /** One teardown step of {@link DeviceModePolicy#TEARDOWN}; never wipes. */
        void teardown();
        /** Replaces the main frame with a blank document so the old page cannot run during the wipe. */
        void blank();
        /** The release wipe of {@link DeviceModePolicy#RELEASE_WIPE}. False: something stayed behind. */
        boolean wipe();
        void applyProfile(Profile profile);
        /** Asks the OS for the lock. False: refused or unsupported. */
        boolean startLock();
        /** Ends any lock this app holds; safe when none is held. */
        void endLock();
        /** The OS says a lock is held now. */
        boolean lockHeld();
        /** Loads /scan of the app origin: the pairing screen when there is no credential. */
        void loadScan();
        /** A {@code deviceMode} event; the host adds {@code lock} and {@code lockSupport} from the OS. */
        void emit(String id, String type, Long configEpoch, Boolean suspended, boolean ok, String code);
    }

    interface Store {
        Identity identity();
        void saveIdentity(Identity identity);
        void clearIdentity();
        /** Set before the shell asks for a lock, cleared after it ended one: finds a lock left by a kill mid-release. */
        boolean lockMarker();
        void lockMarker(boolean held);
    }

    /**
     * The one seam for a server-attested replacement (package NX0d-R): a read that carries {@code replaces}. Returning
     * true would rebind the stored identity to the read's device and keep the lock. Not implemented: {@link #NEVER}.
     */
    interface Rebind {
        boolean accepts(DeviceModeRead read, Identity locked);
    }
    static final Rebind NEVER = (read, locked) -> false;

    private final Host host;
    private final Store store;
    private final Rebind rebind;
    private Profile active = DeviceModePolicy.of("scanner");
    private boolean credentialLost;

    DeviceModeController(Host host, Store store) { this(host, store, NEVER); }

    DeviceModeController(Host host, Store store, Rebind rebind) { this.host = host; this.store = store; this.rebind = rebind; }

    Profile profile() { return active; }

    /** Cold start, before the page loads: the persisted lock applies at once, from the stored type. */
    Profile start() {
        Identity locked = store.identity();
        if (locked == null) {
            if (store.lockMarker()) { host.endLock(); store.lockMarker(false); }
            return active;
        }
        active = DeviceModePolicy.of(locked.type());
        host.applyProfile(active);
        ensureLock();
        return active;
    }

    /** A main-frame document is starting or the app came to the foreground: re-take a lock the OS dropped. */
    void foreground() { if (store.identity() != null && !host.lockHeld()) ensureLock(); }

    /** Every main-frame load: the page's state is gone, so is anything it armed. Never wipes. */
    void pageLoading() { host.teardown(); }

    void onRead(DeviceModeRead read, String hint) {
        Identity locked = store.identity();
        switch (read.kind) {
            case TYPE -> onType(read, locked, hint);
            case UNKNOWN_TYPE -> host.emit(hint, null, null, null, false, "UNKNOWN_TYPE");
            case UNAUTHORIZED -> {
                if (read.releases(locked)) release(DeviceModePolicy.of("scanner"), true, null, hint);
                else host.emit(hint, null, null, null, false, "NO_CREDENTIAL");
            }
            case NO_COOKIE -> {
                if (locked != null && !credentialLost) lostCredential(locked, hint);
                else host.emit(hint, null, null, null, false, "NO_CREDENTIAL");
            }
            case FAILED -> host.emit(hint, null, null, null, false, "READ_FAILED");
        }
    }

    private void onType(DeviceModeRead read, Identity locked, String hint) {
        credentialLost = false;
        Profile next = DeviceModePolicy.of(read.type);
        if (locked == null) { adopt(read, next, hint); return; }
        if (rebind.accepts(read, locked)) { adopt(read, next, hint); return; }
        if (!read.matches(locked)) { lostCredential(locked, hint); return; }
        if (read.releases(locked)) { release(next, false, read, hint); return; }
        // Same device, still a locking type (kiosk to customer): the binding stays, the type and epoch follow.
        store.saveIdentity(new Identity(locked.deviceId(), locked.orgId(), read.type, read.configEpoch));
        enter(read, next, hint);
    }

    /** Only an unlocked shell adopts the identity of a read (`nextLockedIdentity`). */
    private void adopt(DeviceModeRead read, Profile next, String hint) {
        if (next.locks()) store.saveIdentity(new Identity(read.deviceId, read.orgId, read.type, read.configEpoch));
        enter(read, next, hint);
    }

    private void enter(DeviceModeRead read, Profile next, String hint) {
        Profile before = active;
        if (!before.type().equals(next.type())) host.teardown();
        active = next;
        host.applyProfile(next);
        boolean locked = !next.locks() || ensureLock();
        // Entering scan-only mid-page: the page that was loaded under looser rules is replaced (review-i8 L2).
        if (next.scanOnly() && !before.scanOnly()) host.loadScan();
        if (locked) host.emit(hint, read.type, read.configEpoch, read.suspended, true, null);
        else host.emit(hint, read.type, read.configEpoch, read.suspended, false, "LOCK_FAILED");
    }

    private boolean ensureLock() {
        if (host.lockHeld()) return true;
        store.lockMarker(true);
        return host.startLock();
    }

    private void release(Profile next, boolean wipe, DeviceModeRead read, String hint) {
        host.teardown();
        if (wipe) {
            host.blank();
            if (!host.wipe()) { host.emit(hint, null, null, null, false, "READ_FAILED"); return; }
        }
        store.clearIdentity();
        host.endLock();
        store.lockMarker(false);
        active = next;
        host.applyProfile(next);
        if (wipe) host.loadScan();
        if (read != null) host.emit(hint, read.type, read.configEpoch, read.suspended, true, null);
        else host.emit(hint, null, null, null, false, "NO_CREDENTIAL");
    }

    /** Review-i8 M4: wipe, keep the lock and the identity, show the pairing screen. Never the other device's page. */
    private void lostCredential(Identity locked, String hint) {
        credentialLost = true;
        host.teardown();
        host.blank();
        host.wipe();
        active = DeviceModePolicy.of(locked.type());
        host.applyProfile(active);
        host.loadScan();
        host.emit(hint, null, null, null, false, "NO_CREDENTIAL");
    }
}
