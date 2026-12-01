package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotEquals;

import org.json.JSONObject;
import org.junit.Test;

public class InsetsSnapshotTest {
    @Test public void pixelsBecomeCssPixels() {
        InsetsSnapshot snapshot = InsetsSnapshot.of(132, 0, 63, 21, 840, 2.625f);
        assertEquals(50.29, snapshot.top(), 0.001);
        assertEquals(0, snapshot.right(), 0);
        assertEquals(24, snapshot.bottom(), 0);
        assertEquals(8, snapshot.left(), 0);
        assertEquals(320, snapshot.ime(), 0);
    }

    @Test public void negativeOrUnknownDensityGivesZero() {
        assertEquals(0, InsetsSnapshot.css(-5, 2f), 0);
        assertEquals(0, InsetsSnapshot.css(10, 0f), 0);
    }

    @Test public void eventHasTheWireShape() throws Exception {
        JSONObject event = InsetsSnapshot.of(48, 0, 24, 0, 0, 1f).event(2);
        assertEquals("insets", event.getString("event"));
        assertEquals(2, event.getInt("version"));
        assertEquals(48, event.getDouble("top"), 0);
        assertEquals(24, event.getDouble("bottom"), 0);
        assertEquals(0, event.getDouble("ime"), 0);
        assertEquals(7, event.length());
    }

    @Test public void equalSnapshotsAreDeduplicated() {
        assertEquals(InsetsSnapshot.of(48, 0, 24, 0, 0, 1f), InsetsSnapshot.of(48, 0, 24, 0, 0, 1f));
        assertNotEquals(InsetsSnapshot.of(48, 0, 24, 0, 0, 1f), InsetsSnapshot.of(48, 0, 24, 0, 300, 1f));
    }
}
