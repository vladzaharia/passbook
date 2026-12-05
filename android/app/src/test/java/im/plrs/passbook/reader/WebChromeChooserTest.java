package im.plrs.passbook.reader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class WebChromeChooserTest {
    @Test public void theChooserIsRefusedWhenScanOnly() {
        assertFalse(WebChromeHandler.chooserAllowed(true, true, true));
        assertTrue(WebChromeHandler.chooserAllowed(true, true, false));
        assertFalse(WebChromeHandler.chooserAllowed(true, false, false));
        assertFalse(WebChromeHandler.chooserAllowed(false, true, false));
    }
}
