package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class LockupLayoutTest {
    @Test
    public void rowFrom336dp() {
        assertFalse(LockupLayout.useRow(335.9f));
        assertTrue(LockupLayout.useRow(336f));
        assertTrue(LockupLayout.useRow(600f));
        assertFalse(LockupLayout.useRow(0f));
    }

    @Test
    public void rowSizeStepsAt448dp() {
        assertEquals(14f, LockupLayout.rowTextSp(336f), 0f);
        assertEquals(14f, LockupLayout.rowTextSp(447.9f), 0f);
        assertEquals(16f, LockupLayout.rowTextSp(448f), 0f);
    }

    @Test
    public void rowKeepsTheCanvasAspect() {
        assertEquals(159.25f, LockupLayout.rowWidthDp(400f), 0.001f);
        assertEquals(24.5f, LockupLayout.rowHeightDp(500f), 0.001f);
        assertEquals(364f / 49f, LockupLayout.rowWidthDp(500f) / LockupLayout.rowHeightDp(500f), 0.0001f);
    }
}
