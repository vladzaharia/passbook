package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONObject;
import org.junit.Test;

public class LayoutModelTest {
    private static final float D = 2.625f;

    @Test public void noFoldIsUnfoldedWithoutDivision() {
        LayoutModel.Layout layout = LayoutModel.compute(null, false, D);
        assertEquals("unfolded", layout.posture());
        assertNull(layout.division());
        assertTrue(layout.json().isNull("division"));
    }

    @Test public void flatNonSeparatingFoldHasNoDivision() {
        LayoutModel.Layout layout = LayoutModel.compute(new LayoutModel.Fold(false, false, false, true, 1000, 0, 1000, 2000), false, D);
        assertEquals("unfolded", layout.posture());
        assertNull(layout.division());
    }

    @Test public void halfOpenVerticalHingeSeparatesWithZeroWidth() {
        LayoutModel.Layout layout = LayoutModel.compute(new LayoutModel.Fold(true, true, false, true, 1050, 0, 1050, 2100), false, D);
        assertEquals("half-folded", layout.posture());
        assertEquals(new LayoutModel.Division(400, 0, 0, 800), layout.division());
    }

    @Test public void halfOpenHorizontalHingeSeparatesWithZeroHeight() {
        LayoutModel.Layout layout = LayoutModel.compute(new LayoutModel.Fold(true, true, false, false, 0, 1050, 2100, 1050), false, D);
        assertEquals("half-folded", layout.posture());
        assertEquals(new LayoutModel.Division(0, 400, 800, 0), layout.division());
    }

    @Test public void occludingHingeKeepsItsGap() {
        // Surface Duo spanned: an 84 px gap between two screens.
        LayoutModel.Layout layout = LayoutModel.compute(new LayoutModel.Fold(false, true, true, true, 1350, 0, 1434, 1800), false, D);
        assertEquals("unfolded", layout.posture());
        assertEquals(new LayoutModel.Division(514.29, 0, 32, 685.71), layout.division());
    }

    @Test public void coverOnlyIsFoldedWithoutDivision() {
        LayoutModel.Layout layout = LayoutModel.compute(null, true, D);
        assertEquals("folded", layout.posture());
        assertNull(layout.division());
    }

    @Test public void coverDisplayIsFolded() {
        assertTrue(LayoutModel.coverOnly(true, false, false, 411, false));
    }

    @Test public void unfoldedFoldInNarrowSplitScreenIsNotFolded() {
        // The window is narrow but the display is the 2208 px inner screen (about 841 dp).
        assertFalse(LayoutModel.coverOnly(true, false, true, 841, false));
        assertFalse(LayoutModel.coverOnly(true, false, false, 841, false));
    }

    @Test public void phoneWithoutHingeSensorIsNeverFolded() {
        assertFalse(LayoutModel.coverOnly(false, false, false, 411, false));
    }

    @Test public void transientEmptyFeatureListHoldsThePreviousValue() {
        assertFalse(LayoutModel.coverOnly(true, false, true, 411, false));
        assertTrue(LayoutModel.coverOnly(true, false, true, 411, true));
        assertFalse(LayoutModel.coverOnly(true, true, false, 411, true));
    }

    @Test public void jsonCarriesCssRect() throws Exception {
        JSONObject json = LayoutModel.compute(new LayoutModel.Fold(true, true, false, true, 1050, 0, 1050, 2100), false, D).json();
        assertEquals("half-folded", json.getString("posture"));
        JSONObject rect = json.getJSONObject("division");
        assertEquals(400.0, rect.getDouble("x"), 0);
        assertEquals(800.0, rect.getDouble("height"), 0);
        assertEquals(0.0, rect.getDouble("width"), 0);
    }

    @Test public void pxToCssPxAtDensity2625() {
        assertEquals(400.0, LayoutModel.css(1050, D), 0);
        assertEquals(0.38, LayoutModel.css(1, D), 0);
        assertEquals(0, LayoutModel.css(-5, D), 0);
        assertEquals(0, LayoutModel.css(10, 0), 0);
    }

    @Test public void deviceKinds() {
        assertEquals("foldable", LayoutModel.deviceKind(true, 360));
        assertEquals("tablet", LayoutModel.deviceKind(false, 800));
        assertEquals("phone", LayoutModel.deviceKind(false, 411));
    }

    @Test public void displaysEventDescribesTheMainRegion() throws Exception {
        JSONObject event = LayoutModel.displaysEvent(2, "foldable", false, 2100, 1050, D);
        assertEquals("displays", event.getString("event"));
        assertEquals("foldable", event.getString("deviceKind"));
        JSONObject region = event.getJSONArray("regions").getJSONObject(0);
        assertEquals("main", region.getString("id"));
        assertEquals("inner", region.getString("kind"));
        assertEquals(800.0, region.getDouble("width"), 0);
        assertEquals(400.0, region.getDouble("height"), 0);
        assertTrue(region.getBoolean("available"));
        assertEquals("cover", LayoutModel.displaysEvent(2, "foldable", true, 900, 1500, D)
            .getJSONArray("regions").getJSONObject(0).getString("kind"));
    }
}
