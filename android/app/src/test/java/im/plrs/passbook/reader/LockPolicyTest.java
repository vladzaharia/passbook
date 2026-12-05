package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class LockPolicyTest {
    @Test public void thePinningPromptShowsOncePerForeground() {
        LockPolicy policy = new LockPolicy();
        assertTrue(policy.mayPrompt());
        assertFalse(policy.mayPrompt());
        policy.foreground();
        assertTrue(policy.mayPrompt());
    }

    @Test public void supportFollowsPolicyThenThePinSetting() {
        LockPolicy policy = new LockPolicy();
        assertEquals("auto", policy.support(true, 0));
        assertEquals("manual", policy.support(false, 1));
        assertEquals("none", policy.support(false, 0));
    }

    @Test public void aMissingSettingFallsBackToTryingTheLock() {
        LockPolicy policy = new LockPolicy();
        assertEquals("manual", policy.support(false, null));
        policy.probeRefused();
        assertEquals("none", policy.support(false, null));
        assertEquals("auto", policy.support(true, null));
    }
}
