package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.DeviceModeRead.Identity;
import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class DeviceModeControllerTest {
    private static final String PROBLEM = "application/problem+json";

    private static final class Fake implements DeviceModeController.Host, DeviceModeController.Store {
        final List<String> log = new ArrayList<>();
        Identity identity;
        boolean marker, held, wipeOk = true, lockOk = true;

        @Override public void teardown() { log.add("teardown"); }
        @Override public void blank() { log.add("blank"); }
        @Override public boolean wipe() { log.add("wipe"); return wipeOk; }
        @Override public void applyProfile(DeviceModePolicy.Profile profile) { log.add("apply:" + profile.type()); }
        @Override public boolean startLock() { log.add("startLock"); held = lockOk; return lockOk; }
        @Override public void endLock() { log.add("endLock"); held = false; }
        @Override public boolean lockHeld() { return held; }
        @Override public void loadScan() { log.add("loadScan"); }
        @Override public void emit(String id, String type, Long epoch, Boolean suspended, boolean ok, String code) {
            log.add("emit:" + (ok ? type + "@" + epoch : code));
        }
        @Override public Identity identity() { return identity; }
        @Override public void saveIdentity(Identity next) { log.add("save:" + next.type()); identity = next; }
        @Override public void clearIdentity() { log.add("clear"); identity = null; }
        @Override public boolean lockMarker() { return marker; }
        @Override public void lockMarker(boolean value) { marker = value; }
    }

    private static DeviceModeRead type(String type, String device, String org) {
        return DeviceModeRead.type(device, org, type, 4, false);
    }
    private static DeviceModeRead revoked(String reason, String device) {
        return DeviceModeRead.parse(401, false, PROBLEM,
            "{\"code\":\"SCANNER_REVOKED\",\"reason\":\"" + reason + "\",\"deviceId\":\"" + device + "\"}");
    }

    private static Fake locked() {
        Fake fake = new Fake();
        fake.identity = new Identity("d1", "o1", "kiosk", 3);
        fake.marker = true; fake.held = true;
        return fake;
    }

    @Test public void aColdStartAppliesThePersistedLockBeforeAnyRead() {
        Fake fake = new Fake();
        fake.identity = new Identity("d1", "o1", "customer", 3);
        DeviceModeController controller = new DeviceModeController(fake, fake);
        assertEquals("customer", controller.start().type());
        assertEquals(List.of("apply:customer", "startLock"), fake.log);
    }

    @Test public void anUnknownStoredTypeLocksAsKiosk() {
        Fake fake = new Fake();
        fake.identity = new Identity("d1", "o1", "hologram", 3);
        assertEquals("kiosk", new DeviceModeController(fake, fake).start().type());
    }

    @Test public void aLockLeftByAKillWithNoIdentityIsEnded() {
        Fake fake = new Fake();
        fake.marker = true; fake.held = true;
        new DeviceModeController(fake, fake).start();
        assertEquals(List.of("endLock"), fake.log);
        assertFalse(fake.marker);
        Fake none = new Fake();
        new DeviceModeController(none, none).start();
        assertEquals(List.of(), none.log);
    }

    @Test public void anUnlockedShellAdoptsALockingReadAndPersistsItFirst() {
        Fake fake = new Fake();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.start();
        controller.onRead(type("kiosk", "d1", "o1"), "h");
        assertEquals(List.of("save:kiosk", "teardown", "apply:kiosk", "startLock", "loadScan", "emit:kiosk@4"), fake.log);
        assertEquals(new Identity("d1", "o1", "kiosk", 4), fake.identity);
    }

    @Test public void aStaffReadOnAnUnlockedShellLocksNothing() {
        Fake fake = new Fake();
        new DeviceModeController(fake, fake).onRead(type("scanner", "d1", "o1"), null);
        assertNull(fake.identity);
        assertFalse(fake.log.contains("startLock"));
        assertTrue(fake.log.contains("emit:scanner@4"));
    }

    @Test public void aFailedLockStillAppliesTheProfileAndSaysSo() {
        Fake fake = new Fake();
        fake.lockOk = false;
        new DeviceModeController(fake, fake).onRead(type("kiosk", "d1", "o1"), null);
        assertTrue(fake.log.contains("apply:kiosk"));
        assertTrue(fake.log.contains("emit:LOCK_FAILED"));
        assertNotNull(fake.identity);
    }

    @Test public void aSwitchToAStaffTypeReleasesInPlaceWithoutAWipe() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.start();
        fake.log.clear();
        controller.onRead(type("operator", "d1", "o1"), null);
        assertEquals(List.of("teardown", "clear", "endLock", "apply:operator", "emit:operator@4"), fake.log);
        assertFalse(fake.log.contains("wipe"));
        assertNull(fake.identity);
        assertFalse(fake.marker);
    }

    @Test public void unpairedReleasesInTheSafeOrder() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(revoked("unpaired", "d1"), null);
        assertEquals(List.of("teardown", "blank", "wipe", "clear", "endLock", "apply:scanner", "loadScan", "emit:NO_CREDENTIAL"),
            fake.log);
        assertNull(fake.identity);
    }

    @Test public void aFailingWipeKeepsTheIdentityAndTheLock() {
        Fake fake = locked();
        fake.wipeOk = false;
        new DeviceModeController(fake, fake).onRead(revoked("unpaired", "d1"), null);
        assertNotNull(fake.identity);
        assertTrue(fake.held);
        assertFalse(fake.log.contains("clear"));
        assertFalse(fake.log.contains("endLock"));
    }

    @Test public void readsThatMustKeepTheLock() {
        DeviceModeRead[] keeps = {
            revoked("removed", "d1"), revoked("unpaired", "d9"), DeviceModeRead.FAILED,
            type("kiosk", "d1", "o1"), type("customer", "d1", "o1"), type("hologram", "d1", "o1"),
        };
        for (DeviceModeRead read : keeps) {
            Fake fake = locked();
            DeviceModeController controller = new DeviceModeController(fake, fake);
            controller.onRead(read, null);
            assertNotNull(read.kind.name(), fake.identity);
            assertEquals("d1", fake.identity.deviceId());
            assertTrue(read.kind.name(), fake.held);
            assertFalse(read.kind.name(), fake.log.contains("endLock"));
            assertFalse(read.kind.name(), fake.log.contains("wipe"));
        }
    }

    @Test public void aSameDeviceSwitchBetweenLockingTypesKeepsTheBindingAndFollowsTheType() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(type("customer", "d1", "o1"), null);
        assertEquals(new Identity("d1", "o1", "customer", 4), fake.identity);
        assertTrue(fake.held);
    }

    @Test public void aForeignDeviceOrOrgWipesKeepsTheLockAndTheIdentityAndShowsPairing() {
        for (DeviceModeRead read : new DeviceModeRead[] {type("scanner", "d2", "o1"), type("kiosk", "d1", "o2")}) {
            Fake fake = locked();
            new DeviceModeController(fake, fake).onRead(read, null);
            assertEquals(List.of("teardown", "blank", "wipe", "apply:kiosk", "loadScan", "emit:NO_CREDENTIAL"), fake.log);
            assertEquals(new Identity("d1", "o1", "kiosk", 3), fake.identity);
            assertTrue(fake.held);
        }
    }

    @Test public void aLostCredentialWipesOnceThenStopsLooping() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(DeviceModeRead.NO_COOKIE, null);
        assertEquals(1, fake.log.stream().filter("wipe"::equals).count());
        assertNotNull(fake.identity);
        controller.onRead(DeviceModeRead.NO_COOKIE, null);
        assertEquals(1, fake.log.stream().filter("wipe"::equals).count());
        assertEquals(1, fake.log.stream().filter("loadScan"::equals).count());
    }

    @Test public void aReloadOrAFailedReadNeverWipes() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.pageLoading();
        controller.onRead(DeviceModeRead.FAILED, "x");
        assertEquals(List.of("teardown", "emit:READ_FAILED"), fake.log);
    }

    @Test public void foregroundRetakesALockTheOsDropped() {
        Fake fake = locked();
        fake.held = false;
        new DeviceModeController(fake, fake).foreground();
        assertEquals(List.of("startLock"), fake.log);
    }

    @Test public void theRebindSeamIsClosedByDefaultAndOpensForAnAttestedReplacement() {
        Fake closed = locked();
        new DeviceModeController(closed, closed).onRead(type("kiosk", "d2", "o1"), null);
        assertEquals("d1", closed.identity.deviceId());
        Fake open = locked();
        new DeviceModeController(open, open, (read, id) -> true).onRead(type("kiosk", "d2", "o1"), null);
        assertEquals("d2", open.identity.deviceId());
        assertTrue(open.held);
    }
}
