package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.DeviceModePolicy.Profile;
import org.junit.Test;

public class LockTaskPolicyTest {
    private static final Profile SCANNER = DeviceModePolicy.of("scanner");
    private static final Profile OPERATOR = DeviceModePolicy.of("operator");
    private static final Profile KIOSK = DeviceModePolicy.of("kiosk");

    private static final class Fake implements LockTaskPolicy.Os, LockTaskPolicy.Store {
        boolean permitted = true, deviceOwner, dedicated = true, refuse, held, owned;
        int starts, stops;
        @Override public boolean permitted() { return permitted; }
        @Override public boolean deviceOwner() { return deviceOwner; }
        @Override public boolean dedicated() { return dedicated; }
        @Override public boolean start() { starts++; if (refuse) return false; held = true; return true; }
        @Override public void stop() { stops++; held = false; }
        @Override public boolean lockTaskHeld() { return held; }
        @Override public boolean owned() { return owned; }
        @Override public void owned(boolean value) { owned = value; }
    }

    private static LockTaskPolicy policy(Fake fake) { return new LockTaskPolicy(fake, fake); }

    @Test public void locksADedicatedStaffDevice() {
        Fake fake = new Fake();
        assertNull(policy(fake).lock(true, SCANNER));
        assertTrue(fake.held && fake.owned);
        assertNull(policy(new Fake()).lock(true, OPERATOR));
    }

    @Test public void deviceOwnerWithoutDedicatedLocks() {
        Fake fake = new Fake();
        fake.dedicated = false; fake.deviceOwner = true;
        assertNull(policy(fake).lock(true, SCANNER));
    }

    @Test public void refusesWhereLockTaskIsNotAvailable() {
        Fake notPermitted = new Fake(); notPermitted.permitted = false;
        assertEquals("NOT_PERMITTED", policy(notPermitted).lock(true, SCANNER));
        Fake unmanaged = new Fake(); unmanaged.dedicated = false;
        assertEquals("NOT_PERMITTED", policy(unmanaged).lock(true, SCANNER));
        assertEquals(0, notPermitted.starts + unmanaged.starts);
    }

    @Test public void refusesAnUntrustedPageAndALockingProfile() {
        Fake fake = new Fake();
        assertEquals("NOT_PERMITTED", policy(fake).lock(false, SCANNER));
        assertEquals("NOT_PERMITTED", policy(fake).lock(true, KIOSK));
        assertEquals("NOT_PERMITTED", policy(fake).unlock(true, KIOSK));
        assertEquals("NOT_PERMITTED", policy(fake).unlock(false, SCANNER));
        assertEquals(0, fake.starts + fake.stops);
    }

    @Test public void unsupportedWhenTheOsRefusesTheLock() {
        Fake fake = new Fake(); fake.refuse = true;
        assertEquals("UNSUPPORTED", policy(fake).lock(true, SCANNER));
        assertFalse(fake.owned);
    }

    @Test public void lockingTwiceStartsOnce() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.lock(true, SCANNER);
        assertNull(policy.lock(true, SCANNER));
        assertEquals(1, fake.starts);
    }

    @Test public void unlockEndsOnlyALockItStarted() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        fake.held = true; // somebody else's lock
        assertNull(policy.unlock(true, SCANNER));
        assertEquals(0, fake.stops);
        policy.lock(true, SCANNER);
        assertNull(policy.unlock(true, SCANNER));
        assertEquals(1, fake.stops);
        assertFalse(fake.owned);
    }

    @Test public void aLockingProfileTakesTheLockOverAndNeverReleasesIt() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.lock(true, SCANNER);
        policy.profileApplied(KIOSK);
        assertFalse(fake.owned);
        policy.release();
        assertEquals(0, fake.stops);
        assertTrue(fake.held);
    }

    @Test public void aStaffProfileThatCanNoLongerLockReleases() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.lock(true, SCANNER);
        policy.profileApplied(OPERATOR);
        assertEquals(0, fake.stops);
        fake.dedicated = false;
        policy.profileApplied(OPERATOR);
        assertEquals(1, fake.stops);
    }

    @Test public void reconcileForgetsALockTheOsDropped() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.lock(true, SCANNER);
        fake.held = false;
        policy.reconcile();
        assertFalse(fake.owned);
        policy.release();
        assertEquals(0, fake.stops);
    }

    @Test public void advertisedOnlyWhereItCanLock() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        assertTrue(policy.canLock(SCANNER));
        assertFalse(policy.canLock(KIOSK));
        fake.permitted = false;
        assertFalse(policy.canLock(SCANNER));
    }
}
