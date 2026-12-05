package im.plrs.passbook.reader;

import im.plrs.passbook.reader.DeviceModePolicy.Profile;
import im.plrs.passbook.reader.DeviceModeRead.Identity;
import java.util.function.Consumer;

/**
 * Decides the device mode from the shell's own authenticated read, never from the page (NX0d). Pure: every effect goes
 * through {@link Host}, every persisted fact through {@link Store}, so the order of steps is unit-tested.
 *
 * <p>Release order (review-i8 M1): teardown, blank the page (waited for), wipe (verified), clear the identity, end the
 * lock, load /scan. A kill part way relaunches locked with the identity still set and reads the 401 again. A wipe that
 * fails stops the release there, loads /scan and retries on a later read, at most once per backoff window (review-a10
 * L1, L2, L9). A read made against another origin than the one that set the lock never acts (review-a10 H1).
 */
final class DeviceModeController {
    interface Host {
        /** One teardown step of {@link DeviceModePolicy#TEARDOWN}; never wipes. */
        void teardown();
        /** Replaces the main frame with a blank document; {@code then} runs once it committed, or after a timeout. */
        void blank(Runnable then);
        /** The release wipe of {@link DeviceModePolicy#RELEASE_WIPE}, verified. {@code done(false)}: something stayed behind. */
        void wipe(Consumer<Boolean> done);
        /** Monotonic milliseconds, for the wipe backoff. */
        long now();
        void applyProfile(Profile profile);
        /** Asks the OS for the lock. False: refused or unsupported. */
        boolean startLock();
        /** Ends any lock this app holds; safe when none is held. */
        void endLock();
        /** The OS says a lock is held now. */
        boolean lockHeld();
        /** A wipe failed: show the native error with Reload and keep the page on about:blank. Never loads /scan. */
        void wipeFailed();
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
        /** The wipe still owed ({@link #RELEASE} or {@link #LOST}), or null. Persisted with commit: it survives a kill. */
        String wipeOwed();
        void wipeOwed(String kind);
    }
    static final String RELEASE = "release", LOST = "lost";

    private final Host host;
    private final Store store;
    private Profile active = DeviceModePolicy.of("scanner");
    private boolean credentialLost;
    private boolean busy;
    /** The release step that waits for a verified wipe; set while a wipe is owed. */
    private Runnable owed;
    private int failures;
    private long nextWipeAt;
    static final long BACKOFF_MS = 5_000, BACKOFF_MAX_MS = 300_000;

    DeviceModeController(Host host, Store store) { this.host = host; this.store = store; }

    Profile profile() { return active; }

    /** Settings (the way to repoint the shell) are refused while locked or while an identity is stored (review-a10 H1). */
    boolean settingsRefused() { return active.locks() || store.identity() != null; }

    /** An identity stored before it carried an origin belongs to the config origin at first start. */
    static Identity migrated(Identity stored, String configOrigin) {
        if (stored == null || stored.origin() != null) return stored;
        return new Identity(stored.deviceId(), stored.orgId(), stored.type(), stored.configEpoch(), configOrigin);
    }

    /** Cold start, before the page loads: the persisted lock applies at once, from the stored type. */
    Profile start() {
        Identity locked = store.identity();
        String kind = store.wipeOwed();
        if (kind != null) owed = continuation(kind, locked, null);
        if (locked == null) {
            if (store.lockMarker()) { host.endLock(); store.lockMarker(false); }
            return active;
        }
        active = DeviceModePolicy.of(locked.type());
        host.applyProfile(active);
        ensureLock();
        return active;
    }

    /** A wipe is owed (persisted): no page may load until it is verified (review-a10 N1). */
    boolean wipeOwed() { return store.wipeOwed() != null; }

    /** Cold start with a wipe owed: wipe and verify before the first load. False when none is owed. */
    boolean resumeOwed() {
        if (owed == null) return false;
        attempt(null, owed);
        return true;
    }

    /** A main-frame document is starting or the app came to the foreground: re-take a lock the OS dropped. */
    void foreground() { if (store.identity() != null && !host.lockHeld()) ensureLock(); }

    /** Every main-frame load: the page's state is gone, so is anything it armed. Never wipes. */
    void pageLoading() { host.teardown(); }

    private int generation;

    /** Counts rebinds. A read made before one belongs to the old identity and is dropped ({@link #onRead(DeviceModeRead, String, int)}). */
    int generation() { return generation; }

    /** A read requested at {@code madeAt} generation; one from before a rebind never acts: it could wipe the new credential. */
    void onRead(DeviceModeRead read, String hint, int madeAt) {
        if (madeAt != generation) { host.emit(hint, null, null, null, false, "READ_FAILED"); return; }
        onRead(read, hint);
    }

    void onRead(DeviceModeRead read, String hint) {
        if (owed != null) { retryOwed(hint, false); return; }
        Identity locked = store.identity();
        // A read from another origin never releases or adopts a lock; a bound lock with no origin cannot be checked.
        if (locked != null && (locked.origin() == null || !locked.origin().equals(read.origin))) read = DeviceModeRead.FAILED;
        if (busy) { host.emit(hint, null, null, null, false, "READ_FAILED"); return; }
        switch (read.kind) {
            case TYPE -> onType(read, locked, hint);
            case UNKNOWN_TYPE -> {
                if (read.foreign(locked)) lostCredential(locked, hint);
                else host.emit(hint, null, null, null, false, "UNKNOWN_TYPE");
            }
            case UNAUTHORIZED -> {
                if (read.releases(locked)) release(DeviceModePolicy.of("scanner"), true, null, hint);
                else if (read.foreign(locked)) lostCredential(locked, hint);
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
        if (read.replaces(locked)) {
            // NX0d-R: the server says this device replaces the locked one. The read now matches; the save below is the
            // one atomic commit of the whole identity. The lock and the page stay.
            generation++;
            locked = new Identity(read.deviceId, locked.orgId(), read.type, read.configEpoch, locked.origin());
        }
        if (!read.matches(locked)) { lostCredential(locked, hint); return; }
        if (read.releases(locked)) { release(next, false, read, hint); return; }
        // Same device, still a locking type (kiosk to customer): the binding stays, the type and epoch follow.
        store.saveIdentity(locked.withType(read.type, read.configEpoch));
        enter(read, next, hint);
    }

    /** Only an unlocked shell adopts the identity of a read (`nextLockedIdentity`). */
    private void adopt(DeviceModeRead read, Profile next, String hint) {
        if (next.locks()) store.saveIdentity(new Identity(read.deviceId, read.orgId, read.type, read.configEpoch, read.origin));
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
        if (wipe) { wipeThen(RELEASE, hint, continuation(RELEASE, null, hint)); return; }
        host.teardown();
        finishRelease(next, false, read, hint);
    }

    private void finishRelease(Profile next, boolean wiped, DeviceModeRead read, String hint) {
        store.clearIdentity();
        host.endLock();
        store.lockMarker(false);
        active = next;
        host.applyProfile(next);
        if (wiped) host.loadScan();
        if (read != null) host.emit(hint, read.type, read.configEpoch, read.suspended, true, null);
        else host.emit(hint, null, null, null, false, "NO_CREDENTIAL");
    }

    /** Review-i8 M4: wipe, keep the lock and the identity, show the pairing screen. Never the other device's page. */
    private void lostCredential(Identity locked, String hint) {
        wipeThen(LOST, hint, continuation(LOST, locked, hint));
    }

    /** What follows a verified wipe. Rebuilt from the persisted kind after a kill. */
    private Runnable continuation(String kind, Identity locked, String hint) {
        if (RELEASE.equals(kind)) return () -> finishRelease(DeviceModePolicy.of("scanner"), true, null, hint);
        return () -> {
            credentialLost = true;
            if (locked != null) { active = DeviceModePolicy.of(locked.type()); host.applyProfile(active); }
            host.loadScan();
            host.emit(hint, null, null, null, false, "NO_CREDENTIAL");
        };
    }

    /** The Reload button of the error view: retries an owed wipe now. False when none is owed. */
    boolean retryWipe() {
        if (owed == null) return false;
        retryOwed(null, true);
        return true;
    }

    private void retryOwed(String hint, boolean user) {
        if (busy || (!user && host.now() < nextWipeAt)) { host.emit(hint, null, null, null, false, "READ_FAILED"); return; }
        attempt(hint, owed);
    }

    /**
     * Blank, wipe, verify; {@code ok} runs only when the wipe held, and {@code /scan} loads only then. A failed wipe
     * leaves the page on about:blank behind the native error view, says READ_FAILED and backs off: the next read inside
     * the window does not try again, Reload does.
     */
    private void wipeThen(String kind, String hint, Runnable ok) {
        store.wipeOwed(kind);
        if (host.now() < nextWipeAt) { owed = ok; host.emit(hint, null, null, null, false, "READ_FAILED"); return; }
        attempt(hint, ok);
    }

    private void attempt(String hint, Runnable ok) {
        owed = ok;
        host.teardown();
        busy = true;
        host.blank(() -> host.wipe(done -> {
            busy = false;
            if (!done) {
                failures++;
                nextWipeAt = host.now() + Math.min(BACKOFF_MAX_MS, BACKOFF_MS << Math.min(failures - 1, 10));
                host.wipeFailed();
                host.emit(hint, null, null, null, false, "READ_FAILED");
                return;
            }
            failures = 0; nextWipeAt = 0; owed = null; store.wipeOwed(null);
            ok.run();
        }));
    }
}
