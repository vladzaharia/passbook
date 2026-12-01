package im.plrs.passbook.reader;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class InsetsPlanTest {
    @Test public void fallbackPadsBarsAndCutout() {
        assertArrayEquals(new int[] { 10, 132, 20, 63 }, InsetsPlan.fallbackPadding(10, 132, 20, 63, 0));
    }

    @Test public void fallbackBottomIsTheLargerOfBarsAndKeyboard() {
        assertEquals(840, InsetsPlan.fallbackPadding(0, 0, 0, 63, 840)[3]);
        assertEquals(63, InsetsPlan.fallbackPadding(0, 0, 0, 63, 0)[3]);
        assertEquals(63, InsetsPlan.fallbackPadding(0, 0, 0, 63, 40)[3]);
    }

    @Test public void fallbackNeverNegative() {
        assertArrayEquals(new int[] { 0, 0, 0, 0 }, InsetsPlan.fallbackPadding(-1, -2, -3, -4, -5));
    }

    @Test public void firstEventGoesAtOnceThenWaitsOutTheWindow() {
        assertEquals(0, InsetsPlan.delayMs(1000, -1));
        assertEquals(0, InsetsPlan.delayMs(1050, 1000));
        assertEquals(30, InsetsPlan.delayMs(1020, 1000));
        assertEquals(50, InsetsPlan.delayMs(1000, 1000));
    }

    @Test public void keepAwakeOnlyWhileScanningInFront() {
        assertTrue(InsetsPlan.keepAwake(true, true, true, false));
        assertFalse(InsetsPlan.keepAwake(false, true, true, false));
        assertFalse(InsetsPlan.keepAwake(true, false, true, false));
        assertFalse(InsetsPlan.keepAwake(true, true, false, false));
        assertFalse(InsetsPlan.keepAwake(true, true, true, true));
    }

    @Test public void onlyNon2xxShowsTheOverlay() {
        assertFalse(InsetsPlan.httpErrorOverlay(200));
        assertFalse(InsetsPlan.httpErrorOverlay(204));
        assertTrue(InsetsPlan.httpErrorOverlay(404));
        assertTrue(InsetsPlan.httpErrorOverlay(503));
        assertTrue(InsetsPlan.httpErrorOverlay(199));
        assertTrue(InsetsPlan.httpErrorOverlay(300));
    }
}
