package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.DeviceModeRead.Identity;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.junit.Test;

public class DeviceModeControllerTest {
    private static final String PROBLEM = "application/problem+json";
    private static final String ORIGIN = "https://passbook.mobile";

    private static class Fake implements DeviceModeController.Host, DeviceModeController.Store {
        final List<String> log = new ArrayList<>();
        Identity identity;
        boolean marker, held, wipeOk = true, lockOk = true;
        long now = 1_000;

        @Override public void teardown() { log.add("teardown"); }
        @Override public void blank(Runnable then) { log.add("blank"); then.run(); }
        @Override public void wipe(Consumer<Boolean> done) { log.add("wipe"); done.accept(wipeOk); }
        @Override public long now() { return now; }
        @Override public void applyProfile(DeviceModePolicy.Profile profile) { log.add("apply:" + profile.type()); }
        @Override public boolean startLock() { log.add("startLock"); held = lockOk; return lockOk; }
        @Override public void endLock() { log.add("endLock"); held = false; }
        @Override public boolean lockHeld() { return held; }
        @Override public void wipeFailed() { log.add("wipeFailed"); }
        @Override public void loadScan() { log.add("loadScan"); }
        @Override public void emit(String id, String type, Long epoch, Boolean suspended, boolean ok, String code) {
            log.add("emit:" + (ok ? type + "@" + epoch : code));
        }
        @Override public Identity identity() { return identity; }
        @Override public void saveIdentity(Identity next) { log.add("save:" + next.type()); identity = next; }
        @Override public void clearIdentity() { log.add("clear"); identity = null; }
        String owedKind;
        @Override public String wipeOwed() { return owedKind; }
        @Override public void wipeOwed(String kind) { owedKind = kind; }
        @Override public boolean lockMarker() { return marker; }
        @Override public void lockMarker(boolean value) { marker = value; }
    }

    private static DeviceModeRead type(String type, String device, String org) {
        return DeviceModeRead.type(device, org, type, 4, false).withOrigin(ORIGIN);
    }
    private static DeviceModeRead revoked(String reason, String device) {
        return DeviceModeRead.parse(401, false, PROBLEM,
            "{\"code\":\"SCANNER_REVOKED\",\"reason\":\"" + reason + "\",\"deviceId\":\"" + device + "\"}").withOrigin(ORIGIN);
    }

    private static Fake locked() {
        Fake fake = new Fake();
        fake.identity = new Identity("d1", "o1", "kiosk", 3, ORIGIN);
        fake.marker = true; fake.held = true;
        return fake;
    }

    @Test public void aColdStartAppliesThePersistedLockBeforeAnyRead() {
        Fake fake = new Fake();
        fake.identity = new Identity("d1", "o1", "customer", 3, ORIGIN);
        DeviceModeController controller = new DeviceModeController(fake, fake);
        assertEquals("customer", controller.start().type());
        assertEquals(List.of("apply:customer", "startLock"), fake.log);
    }

    @Test public void anUnknownStoredTypeLocksAsKiosk() {
        Fake fake = new Fake();
        fake.identity = new Identity("d1", "o1", "hologram", 3, ORIGIN);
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
        assertEquals(new Identity("d1", "o1", "kiosk", 4, ORIGIN), fake.identity);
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
        assertFalse("fail closed: no page after a failed wipe", fake.log.contains("loadScan"));
        assertTrue(fake.log.contains("wipeFailed"));
        assertTrue(fake.log.contains("emit:READ_FAILED"));
    }

    @Test public void readsThatMustKeepTheLock() {
        DeviceModeRead[] keeps = {
            revoked("removed", "d1"), DeviceModeRead.FAILED,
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
        assertEquals(new Identity("d1", "o1", "customer", 4, ORIGIN), fake.identity);
        assertTrue(fake.held);
    }

    @Test public void aForeignDeviceOrOrgWipesKeepsTheLockAndTheIdentityAndShowsPairing() {
        for (DeviceModeRead read : new DeviceModeRead[] {type("scanner", "d2", "o1"), type("kiosk", "d1", "o2")}) {
            Fake fake = locked();
            new DeviceModeController(fake, fake).onRead(read, null);
            assertEquals(List.of("teardown", "blank", "wipe", "apply:kiosk", "loadScan", "emit:NO_CREDENTIAL"), fake.log);
            assertEquals(new Identity("d1", "o1", "kiosk", 3, ORIGIN), fake.identity);
            assertTrue(fake.held);
        }
    }

    @Test public void aLostCredentialWipesOnceThenStopsLooping() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        assertEquals(1, fake.log.stream().filter("wipe"::equals).count());
        assertNotNull(fake.identity);
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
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

    private static DeviceModeRead replacing(String type, String device, String org, String replaces) {
        return DeviceModeRead.type(device, org, type, 4, false, replaces).withOrigin(ORIGIN);
    }

    @Test public void aReplacementReadRebindsTheLockedIdentityAndKeepsTheLock() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertEquals(new Identity("d2", "o1", "kiosk", 4, ORIGIN), fake.identity);
        assertTrue(fake.held);
        assertEquals(1, count(fake, "save:kiosk"));
        assertTrue(fake.log.contains("emit:kiosk@4"));
        assertEquals(0, count(fake, "wipe"));
        assertEquals(0, count(fake, "clear"));
    }

    @Test public void theReplacementMayChangeTheType() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(replacing("customer", "d2", "o1", "d1"), null);
        assertEquals("customer", fake.identity.type());
        assertEquals("d2", fake.identity.deviceId());
    }

    @Test public void aWrongOrgOrWrongReplacesKeepsTheLockAndWipes() {
        DeviceModeRead[] reads = { replacing("kiosk", "d2", "o9", "d1"), replacing("kiosk", "d2", "o1", "d7"),
            replacing("kiosk", "d2", "o1", null) };
        for (DeviceModeRead read : reads) {
            Fake fake = locked();
            new DeviceModeController(fake, fake).onRead(read, null);
            assertEquals("d1", fake.identity.deviceId());
            assertEquals(1, count(fake, "wipe"));
            assertEquals("lost", fake.owedKind == null ? "lost" : fake.owedKind);
            assertTrue(fake.log.contains("emit:NO_CREDENTIAL"));
        }
    }

    @Test public void anUnauthorizedReadNeverRebinds() {
        Fake fake = locked();
        DeviceModeRead read = DeviceModeRead.parse(401, false, PROBLEM,
            "{\"code\":\"SCANNER_REVOKED\",\"reason\":\"removed\",\"deviceId\":\"d2\",\"orgId\":\"o1\",\"replaces\":\"d1\"}")
            .withOrigin(ORIGIN);
        new DeviceModeController(fake, fake).onRead(read, null);
        assertEquals("d1", fake.identity.deviceId());
        assertEquals(1, count(fake, "wipe"));
    }

    @Test public void withNoLockedIdentityReplacesIsIgnored() {
        Fake fake = new Fake();
        new DeviceModeController(fake, fake).onRead(replacing("scanner", "d2", "o1", "d1"), null);
        assertNull(fake.identity);
        Fake kiosk = new Fake();
        new DeviceModeController(kiosk, kiosk).onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertEquals(new Identity("d2", "o1", "kiosk", 4, ORIGIN), kiosk.identity);
        assertEquals(1, count(kiosk, "save:kiosk"));
    }

    @Test public void laterReadsAfterTheRebindMatchNormallyAndRebindOnce() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        controller.onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertEquals(2, count(fake, "save:kiosk"));
        assertEquals(0, count(fake, "wipe"));
        assertEquals("d2", fake.identity.deviceId());
        // The replaced device is gone: a read naming d1 is foreign now.
        controller.onRead(type("kiosk", "d1", "o1"), null);
        assertEquals("d2", fake.identity.deviceId());
        assertEquals(1, count(fake, "wipe"));
    }

    @Test public void theReboundIdentitySurvivesARestartAndKeepsItsLock() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        fake.log.clear(); fake.held = false;
        DeviceModeController restarted = new DeviceModeController(fake, fake);
        assertEquals("kiosk", restarted.start().type());
        assertEquals(List.of("apply:kiosk", "startLock"), fake.log);
        assertTrue(restarted.settingsRefused());
        restarted.onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertEquals(0, count(fake, "wipe"));
    }

    @Test public void theLockIsNeverEndedByARebind() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertEquals(0, count(fake, "endLock"));
        assertEquals(0, count(fake, "startLock"));
        assertTrue(fake.marker);
    }

    @Test public void aReplacementIntoAKioskKeepsTheLock() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertTrue(fake.held);
        assertEquals(0, count(fake, "endLock"));
        assertEquals(0, count(fake, "wipe"));
    }

    @Test public void aReplacementIntoScannerOrOperatorReleasesTheLockWithoutAWipe() {
        for (String type : new String[] { "scanner", "operator" }) {
            Fake fake = locked();
            new DeviceModeController(fake, fake).onRead(replacing(type, "d2", "o1", "d1"), null);
            assertNull(fake.identity);
            assertFalse(fake.held);
            assertEquals(0, count(fake, "wipe"));
            assertEquals(1, count(fake, "endLock"));
        }
    }

    @Test public void replacesNamingTheReadsOwnDeviceNeverRebinds() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(replacing("kiosk", "d1", "o1", "d1"), null);
        assertEquals(0, count(fake, "wipe"));
        assertEquals("d1", fake.identity.deviceId());
        assertEquals(0, controller.generation());
    }

    @Test public void aLateReadForTheOldDeviceAfterARebindNeverWipesTheNewCredential() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        int before = controller.generation();
        controller.onRead(replacing("kiosk", "d2", "o1", "d1"), null);
        assertEquals(before + 1, controller.generation());
        controller.onRead(revoked("removed", "d1"), null, before);
        controller.onRead(type("kiosk", "d1", "o1"), null, before);
        controller.onRead(type("kiosk", "d9", "o9"), null, before);
        assertEquals(0, count(fake, "wipe"));
        assertEquals("d2", fake.identity.deviceId());
        controller.onRead(type("kiosk", "d2", "o1"), null, controller.generation());
        assertEquals(0, count(fake, "wipe"));
    }

    @Test public void aCrossOriginReadCarryingReplacesDoesNotRebind() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(replacing("kiosk", "d2", "o1", "d1").withOrigin("https://evil.example"), null);
        assertEquals("d1", fake.identity.deviceId());
        assertEquals(0, count(fake, "save:kiosk"));
    }

    private static long count(Fake fake, String entry) { return fake.log.stream().filter(entry::equals).count(); }

    @Test public void aForgedUnpairedOrScannerReadFromAnotherOriginKeepsTheLock() {
        DeviceModeRead[] forged = {
            revoked("unpaired", "d1").withOrigin("https://evil.example"),
            type("scanner", "d1", "o1").withOrigin("https://evil.example"),
            type("kiosk", "d9", "o9").withOrigin("https://evil.example"),
            revoked("unpaired", "d1").withOrigin(null),
        };
        for (DeviceModeRead read : forged) {
            Fake fake = locked();
            new DeviceModeController(fake, fake).onRead(read, null);
            assertNotNull(fake.identity);
            assertTrue(fake.held);
            assertEquals(0, count(fake, "wipe"));
            assertFalse(fake.log.contains("endLock"));
            assertFalse(fake.log.contains("clear"));
            assertTrue(fake.log.contains("emit:READ_FAILED"));
        }
    }

    @Test public void aLockWithoutAnOriginIsNeverReleasedByARead() {
        Fake fake = locked();
        fake.identity = new Identity("d1", "o1", "kiosk", 3, null);
        new DeviceModeController(fake, fake).onRead(revoked("unpaired", "d1"), null);
        assertNotNull(fake.identity);
        assertTrue(fake.held);
        assertEquals(0, count(fake, "wipe"));
    }

    @Test public void anOldIdentityTakesTheConfigOriginAtFirstStart() {
        Identity old = new Identity("d1", "o1", "kiosk", 3, null);
        assertEquals(new Identity("d1", "o1", "kiosk", 3, ORIGIN), DeviceModeController.migrated(old, ORIGIN));
        Identity set = new Identity("d1", "o1", "kiosk", 3, "https://other.example");
        assertEquals(set, DeviceModeController.migrated(set, ORIGIN));
        assertNull(DeviceModeController.migrated(null, ORIGIN));
    }

    @Test public void settingsAreRefusedWhileLockedOrBound() {
        Fake plain = new Fake();
        DeviceModeController open = new DeviceModeController(plain, plain);
        open.start();
        assertFalse(open.settingsRefused());
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.start();
        assertTrue(controller.settingsRefused());
        fake.identity = new Identity("d1", "o1", "scanner", 3, ORIGIN);
        assertTrue(controller.settingsRefused());
    }

    @Test public void aForeignOrgOrDeviceOnA401WipesAndKeepsTheLock() {
        DeviceModeRead otherDevice = revoked("unpaired", "d9");
        DeviceModeRead otherOrg = DeviceModeRead.parse(401, false, PROBLEM,
            "{\"code\":\"SCANNER_REVOKED\",\"reason\":\"removed\",\"deviceId\":\"d1\",\"orgId\":\"o9\"}").withOrigin(ORIGIN);
        for (DeviceModeRead read : new DeviceModeRead[] {otherDevice, otherOrg}) {
            Fake fake = locked();
            new DeviceModeController(fake, fake).onRead(read, null);
            assertEquals(1, count(fake, "wipe"));
            assertNotNull(fake.identity);
            assertTrue(fake.held);
            assertFalse(fake.log.contains("endLock"));
            assertTrue(fake.log.contains("loadScan"));
        }
    }

    @Test public void anUnknownTypeFromAnotherDeviceWipesButOwnDeviceKeepsTheLock() {
        Fake foreign = locked();
        new DeviceModeController(foreign, foreign).onRead(type("hologram", "d9", "o1"), null);
        assertEquals(1, count(foreign, "wipe"));
        assertTrue(foreign.held);
        Fake own = locked();
        new DeviceModeController(own, own).onRead(type("hologram", "d1", "o1"), null);
        assertEquals(0, count(own, "wipe"));
        assertTrue(own.log.contains("emit:UNKNOWN_TYPE"));
    }

    @Test public void reloadRetriesAnOwedWipeAndLoadsScanOnlyAfterItHolds() {
        Fake fake = locked();
        fake.wipeOk = false;
        DeviceModeController controller = new DeviceModeController(fake, fake);
        assertFalse("nothing owed", controller.retryWipe());
        controller.onRead(revoked("unpaired", "d1"), null);
        assertEquals(0, count(fake, "loadScan"));
        assertTrue(controller.retryWipe());
        assertEquals("reload ignores the backoff", 2, count(fake, "wipe"));
        assertEquals(0, count(fake, "loadScan"));
        fake.wipeOk = true;
        assertTrue(controller.retryWipe());
        assertEquals(1, count(fake, "loadScan"));
        assertNull(fake.identity);
        assertFalse("settled", controller.retryWipe());
    }

    @Test public void theNextReadRetriesTheOwedWipeAfterTheBackoffWhateverItSays() {
        Fake fake = locked();
        fake.wipeOk = false;
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(revoked("unpaired", "d1"), null);
        controller.onRead(DeviceModeRead.FAILED, null);
        assertEquals("inside the window", 1, count(fake, "wipe"));
        fake.now += DeviceModeController.BACKOFF_MS + 1;
        fake.wipeOk = true;
        controller.onRead(DeviceModeRead.FAILED, null);
        assertEquals(2, count(fake, "wipe"));
        assertEquals(1, count(fake, "loadScan"));
        assertNull(fake.identity);
    }

    @Test public void aSameDeviceRemovedKeepsTheLockAndTheCredential() {
        Fake fake = locked();
        new DeviceModeController(fake, fake).onRead(revoked("removed", "d1"), null);
        assertEquals(0, count(fake, "wipe"));
        assertTrue(fake.held);
        assertNotNull(fake.identity);
    }

    @Test public void aFailedWipeIsNotRememberedAsLostAndRetriesAfterTheBackoff() {
        Fake fake = locked();
        fake.wipeOk = false;
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        assertEquals(1, count(fake, "wipe"));
        assertEquals(0, count(fake, "loadScan"));
        assertTrue(fake.log.contains("emit:READ_FAILED"));
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        assertEquals("inside the window", 1, count(fake, "wipe"));
        assertEquals(0, count(fake, "loadScan"));
        fake.now += DeviceModeController.BACKOFF_MS + 1;
        fake.wipeOk = true;
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        assertEquals(2, count(fake, "wipe"));
        assertTrue(fake.log.contains("emit:NO_CREDENTIAL"));
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        assertEquals("lost once the wipe held", 2, count(fake, "wipe"));
    }

    @Test public void theBackoffDoublesAndCaps() {
        Fake fake = locked();
        fake.wipeOk = false;
        DeviceModeController controller = new DeviceModeController(fake, fake);
        long wipes = 0;
        for (int i = 0; i < 14; i++) {
            fake.now += DeviceModeController.BACKOFF_MAX_MS + 1;
            controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
            assertEquals(++wipes, count(fake, "wipe"));
        }
        fake.now += DeviceModeController.BACKOFF_MS;
        controller.onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        assertEquals("a 5 s gap is inside a long backoff", wipes, count(fake, "wipe"));
    }

    @Test public void aReadDuringAWipeIsRefusedNotQueued() {
        Fake fake = locked();
        List<Runnable> pending = new ArrayList<>();
        DeviceModeController[] holder = new DeviceModeController[1];
        Fake slow = new Fake() {
            @Override public void blank(Runnable then) { log.add("blank"); pending.add(then); }
        };
        slow.identity = fake.identity; slow.marker = true; slow.held = true;
        holder[0] = new DeviceModeController(slow, slow);
        holder[0].onRead(DeviceModeRead.NO_COOKIE.withOrigin(ORIGIN), null);
        holder[0].onRead(revoked("unpaired", "d1"), null);
        assertEquals(0, count(slow, "wipe"));
        assertTrue(slow.log.contains("emit:READ_FAILED"));
        pending.get(0).run();
        assertEquals(1, count(slow, "wipe"));
    }

    @Test public void theOwedWipeSurvivesANewControllerInstance() {
        Fake fake = locked(); fake.wipeOk = false;
        DeviceModeController first = new DeviceModeController(fake, fake);
        first.onRead(revoked("unpaired", "d1"), null);
        assertEquals(DeviceModeController.RELEASE, fake.owedKind);
        DeviceModeController second = new DeviceModeController(fake, fake);
        assertTrue(second.wipeOwed());
    }

    @Test public void aColdStartWithAWipeOwedWipesBeforeAnyLoad() {
        Fake fake = locked(); fake.owedKind = DeviceModeController.RELEASE;
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.start();
        assertTrue(controller.wipeOwed());
        assertTrue(controller.resumeOwed());
        int wipe = fake.log.indexOf("wipe"), load = fake.log.indexOf("loadScan");
        assertTrue(wipe >= 0 && load > wipe);
        assertFalse(controller.wipeOwed());
        assertNull(fake.identity);
    }

    @Test public void aColdStartWipeThatFailsKeepsTheFlagAndLoadsNothing() {
        Fake fake = locked(); fake.owedKind = DeviceModeController.LOST; fake.wipeOk = false;
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.start();
        controller.resumeOwed();
        assertTrue(controller.wipeOwed());
        assertFalse(fake.log.contains("loadScan"));
        assertTrue(fake.log.contains("wipeFailed"));
    }

    @Test public void noWipeOwedMeansNothingToResume() {
        Fake fake = locked();
        DeviceModeController controller = new DeviceModeController(fake, fake);
        controller.start();
        assertFalse(controller.resumeOwed());
    }
}
