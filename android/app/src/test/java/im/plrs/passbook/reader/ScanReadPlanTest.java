package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ScanReadPlanTest {
    private static final String[] TYPES = {"scanner", "operator", "kiosk", "customer", "monitor"};

    private static ScanReadPlan hello() { ScanReadPlan plan = new ScanReadPlan(); plan.hello(); return plan; }

    private static boolean wanted(ScanReadPlan plan, int version, String type) {
        return plan.readerWanted(true, true, false, false, version, type);
    }

    @Test public void v1StartStopIsWalletVasOnlyOnEveryDevice() {
        for (String type : TYPES) {
            ScanReadPlan plan = hello();
            assertFalse(type, wanted(plan, 1, type));
            plan.startStop(true, 1, false, false, false);
            assertTrue(type, plan.vas());
            assertFalse(type, plan.tags(false, 1, type));
            assertEquals("Pause NFC", plan.label());
            plan.startStop(false, 1, false, false, false);
            assertFalse(type, wanted(plan, 1, type));
            assertEquals("Start NFC", plan.label());
            assertEquals("NFC paused", plan.idle(true, false, true));
        }
    }

    @Test public void v1PauseButtonTogglesLabelAndIdleText() {
        ScanReadPlan plan = hello();
        plan.startStop(true, 1, false, false, false);
        plan.toggleArmed();
        assertFalse(plan.armed());
        assertEquals("Start NFC", plan.label());
        assertEquals("NFC paused", plan.idle(true, false, true));
        assertFalse(wanted(plan, 1, "scanner"));
        plan.toggleArmed();
        assertEquals("Pause NFC", plan.label());
        assertTrue(wanted(plan, 1, "scanner"));
    }

    @Test public void v2WithoutOptInReadsNothingContinuously() {
        for (String type : TYPES) assertFalse(type, wanted(hello(), 2, type));
    }

    @Test public void v2StartWithFormatsOptsInOnDevicesThatScan() {
        for (String type : TYPES) {
            ScanReadPlan plan = hello();
            plan.startStop(true, 2, true, true, false);
            boolean scans = !type.equals("customer") && !type.equals("monitor") && !type.equals("kiosk");
            assertTrue(type, plan.vas());
            assertEquals(type, scans, plan.tags(false, 2, type));
            assertTrue(type, wanted(plan, 2, type));
        }
    }

    @Test public void v2StopEndsContinuousReads() {
        ScanReadPlan plan = hello();
        plan.startStop(true, 2, true, true, true);
        assertTrue(plan.tags(false, 2, "scanner"));
        plan.startStop(false, 2, true, false, true);
        assertFalse(plan.tags(false, 2, "scanner"));
        assertTrue("wallet-vas still armed", plan.vas());
        plan.startStop(false, 2, true, true, false);
        assertFalse(wanted(plan, 2, "scanner"));
        plan.startStop(true, 2, true, true, false);
        plan.startStop(false, 2, false, false, false);
        assertFalse("a plain stop clears everything", wanted(plan, 2, "scanner"));
    }

    @Test public void v2PauseStopsContinuousReadsAndRestartResumes() {
        ScanReadPlan plan = hello();
        plan.startStop(true, 2, true, true, false);
        plan.toggleArmed();
        assertFalse(wanted(plan, 2, "scanner"));
        assertEquals("Start NFC", plan.label());
        assertEquals("NFC paused", plan.idle(true, false, true));
        plan.toggleArmed();
        assertTrue(wanted(plan, 2, "scanner"));
    }

    @Test public void oneShotReadsRegardlessOfOptInAndDevice() {
        for (String type : TYPES) {
            ScanReadPlan plan = hello();
            assertTrue(type, plan.tags(true, 2, type));
            assertTrue(type, plan.readerWanted(true, true, false, true, 2, type));
            assertTrue(type, plan.noticesErrors(true));
            assertFalse(type, plan.noticesErrors(false));
        }
    }

    @Test public void notBackgroundNotReadyOrConfiguringStopsTheReader() {
        ScanReadPlan plan = hello();
        plan.startStop(true, 2, true, true, true);
        assertFalse(plan.readerWanted(false, true, false, false, 2, "scanner"));
        assertFalse(plan.readerWanted(true, false, false, false, 2, "scanner"));
        assertFalse(plan.readerWanted(true, true, true, false, 2, "scanner"));
        assertEquals("Waiting for verifier connection", plan.idle(false, false, true));
        assertEquals("NFC paused", plan.idle(true, true, true));
    }

    @Test public void resetClearsOptInButNotThePauseButton() {
        ScanReadPlan plan = hello();
        plan.startStop(true, 2, true, true, true);
        plan.reset();
        assertTrue(plan.armed());
        assertTrue("default wallet-vas", plan.vas());
        assertFalse(plan.tags(false, 2, "scanner"));
    }

    @Test public void idleTextFollowsReading() {
        ScanReadPlan plan = hello();
        plan.startStop(true, 1, false, false, false);
        assertEquals("Barcode ready · NFC capture unverified", plan.idle(true, false, true));
        assertEquals("NFC unavailable · barcode ready", plan.idle(true, false, false));
    }

    @Test public void errorNoticesOnlyWhileArmed() {
        ScanReadPlan plan = hello();
        assertFalse(plan.noticesErrors(false));
        plan.startStop(true, 2, true, false, true);
        assertTrue(plan.noticesErrors(false));
    }
}
