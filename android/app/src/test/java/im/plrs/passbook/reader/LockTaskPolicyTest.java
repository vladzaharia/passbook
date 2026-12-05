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
        boolean permitted = true, dedicated = true, refuse, held, owned;
        int starts, stops;
        @Override public boolean permitted() { return permitted; }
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

    @Test public void refusesWhereLockTaskIsNotAvailable() {
        Fake notPermitted = new Fake(); notPermitted.permitted = false;
        assertEquals("NOT_PERMITTED", policy(notPermitted).lock(true, SCANNER));
        assertEquals(0, notPermitted.starts);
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
        fake.dedicated = false;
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
        fake.permitted = false;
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

    @Test public void dedicatedLocksByItselfOnceTheTypeIsConfirmed() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        assertFalse(policy.autoLock(SCANNER)); // no read yet
        assertTrue(policy.typeConfirmed(SCANNER));
        assertTrue(fake.held && fake.owned);
        assertFalse(policy.autoLock(SCANNER)); // resume while held: nothing to do
        fake.held = false; // the OS dropped it
        assertTrue(policy.autoLock(SCANNER));
        assertEquals(2, fake.starts);
    }

    @Test public void notDedicatedOrNotAllowlistedNeverAutoLocks() {
        Fake open = new Fake(); open.dedicated = false;
        assertFalse(policy(open).typeConfirmed(SCANNER));
        Fake denied = new Fake(); denied.permitted = false;
        assertFalse(policy(denied).typeConfirmed(OPERATOR));
        assertFalse(policy(new Fake()).typeConfirmed(KIOSK));
    }

    @Test public void underDedicatedThePageCannotUnlock() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.typeConfirmed(SCANNER);
        assertEquals("NOT_PERMITTED", policy.unlock(true, SCANNER));
        assertTrue(fake.held);
        assertEquals(0, fake.stops);
    }

    @Test public void unpairReleasesAndDoesNotRelock() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.typeConfirmed(SCANNER);
        policy.release();
        assertFalse(fake.held);
        assertFalse(policy.autoLock(SCANNER));
    }

    @Test public void kioskTakeoverKeepsTheLockAfterAutoLock() {
        Fake fake = new Fake();
        LockTaskPolicy policy = policy(fake);
        policy.typeConfirmed(SCANNER);
        policy.profileApplied(KIOSK);
        policy.release();
        assertTrue(fake.held);
        assertFalse(policy.autoLock(SCANNER));
    }
}
