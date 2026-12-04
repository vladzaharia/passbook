package im.plrs.passbook.reader;

import im.plrs.passbook.reader.DeviceModePolicy.Profile;

/**
 * The lock of a dedicated staff device (Scanner or Operator): the decisions, with every effect behind {@link Os} and
 * {@link Store}. Pure. It locks only where the EMM's DPC allowlists this app ({@code isLockTaskPermitted}), and never
 * falls back to screen pinning. Managed {@code dedicated} is the admin's intent: the shell locks by itself once a read
 * confirms a staff type, and the page may not undo it. Without {@code dedicated} the page's {@code lockTask} op decides. A lock held for a Kiosk, Customer or Monitor profile belongs to the device mode and is never ended here.
 */
final class LockTaskPolicy {
    static final String NOT_PERMITTED = "NOT_PERMITTED", UNSUPPORTED = "UNSUPPORTED";

    interface Os {
        /** {@code DevicePolicyManager.isLockTaskPermitted(packageName)}. */
        boolean permitted();
        /** The managed {@code dedicated} restriction. */
        boolean dedicated();
        /** {@code startLockTask()}. False: refused. */
        boolean start();
        void stop();
        /** The OS says full lock task is held now (not screen pinning). */
        boolean lockTaskHeld();
    }

    interface Store {
        /** This class started the lock that is held now. Persisted: it survives a kill. */
        boolean owned();
        void owned(boolean owned);
    }

    private final Os os;
    private final Store store;
    /** A device-mode read confirmed a staff type this run. In memory: every start reads again. */
    private boolean staffConfirmed;

    LockTaskPolicy(Os os, Store store) { this.os = os; this.store = store; }

    /** A staff profile on a device that can lock with full lock task. Advertised and answered the same way. */
    boolean canLock(Profile profile) {
        return !profile.locks() && os.permitted();
    }

    /** Null: locked (or already locked by this class). Otherwise the contract's code. */
    String lock(boolean pageTrusted, Profile profile) {
        if (!pageTrusted || profile.locks() || !canLock(profile)) return NOT_PERMITTED;
        if (store.owned() && os.lockTaskHeld()) return null;
        if (!os.start()) return UNSUPPORTED;
        store.owned(true);
        return null;
    }

    /** Null: released, or nothing of ours was held. A locking profile is refused: its lock is not ours to end. */
    String unlock(boolean pageTrusted, Profile profile) {
        if (!pageTrusted || profile.locks() || os.dedicated()) return NOT_PERMITTED;
        release();
        return null;
    }

    /** Ends the lock this class started; leaves any other lock alone. */
    void release() {
        staffConfirmed = false;
        if (!store.owned()) return;
        store.owned(false);
        os.stop();
    }

    /** A locking profile took over (type change to Kiosk, Customer or Monitor): the lock stays, no longer ours. */
    void handOver() { staffConfirmed = false; if (store.owned()) store.owned(false); }

    /** A profile applied: a locking one takes the lock over; a staff one that can no longer lock gives it up. */
    void profileApplied(Profile profile) {
        if (profile.locks()) handOver();
        else if (store.owned() && !canLock(profile)) release();
    }

    /** Cold start or resume: forget ownership the OS no longer backs. */
    void reconcile() { if (store.owned() && !os.lockTaskHeld()) store.owned(false); }

    /** A read confirmed the type. True: the shell just locked itself (the caller reports the new lock state). */
    boolean typeConfirmed(Profile profile) {
        staffConfirmed = !profile.locks();
        return autoLock(profile);
    }

    /** Start, after pairing and on resume: a managed {@code dedicated} staff device locks by itself, once the type is confirmed. */
    boolean autoLock(Profile profile) {
        if (!staffConfirmed || profile.locks() || !canLock(profile) || !os.dedicated() || os.lockTaskHeld()) return false;
        if (!os.start()) return false;
        store.owned(true);
        return true;
    }
}
