package im.plrs.passbook.reader;

import static org.junit.Assert.*;

import org.junit.Test;

public class PageGateTest {
    private static final String O = "https://passbook.mobile";

    @Test public void trustedOnlyOnConfiguredTrustedOrigin() {
        assertTrue(PageGate.trusted(O + "/admin", O, ""));
        assertFalse(PageGate.trusted("https://evil.com/", O, ""));
        assertFalse(PageGate.trusted("http://passbook.mobile/", O, ""));
        assertFalse(PageGate.trusted(null, O, ""));
        assertFalse(PageGate.trusted(O + "/", null, ""));
        assertFalse(PageGate.trusted("https://evil.com/", "https://evil.com", ""));
    }

    @Test public void devOriginOnlyWhenGiven() {
        assertTrue(PageGate.trusted("https://10.0.2.2:8443/x", "https://10.0.2.2:8443", "https://10.0.2.2:8443"));
        assertFalse(PageGate.trusted("https://10.0.2.2:8443/x", "https://10.0.2.2:8443", ""));
    }
}
