package im.plrs.passbook.reader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public final class PageGateTest {
    private static final String DEV = "https://10.0.2.2:8443";

    @Test public void scanPathsOnly() {
        assertTrue(PageGate.isScanPath("/scan"));
        assertTrue(PageGate.isScanPath("/scan/desk"));
        assertFalse(PageGate.isScanPath("/scanner"));
        assertFalse(PageGate.isScanPath("/scan.evil"));
        assertFalse(PageGate.isScanPath("/admin/scan"));
        assertFalse(PageGate.isScanPath("/"));
        assertFalse(PageGate.isScanPath(""));
        assertFalse(PageGate.isScanPath(null));
    }

    @Test public void trustedOriginAndScanPath() {
        PageGate gate = new PageGate(DEV);
        assertTrue(gate.scanPage("https://passbook.mobile/scan"));
        assertTrue(gate.scanPage("https://passbook.mobile/scan/x?a=1#b"));
        assertTrue(gate.scanPage(DEV + "/scan"));
        assertFalse(gate.scanPage("https://passbook.mobile/admin"));
        assertFalse(gate.scanPage("https://passbook.mobile/"));
        assertFalse(gate.scanPage("https://evil.example/scan"));
        assertFalse(gate.scanPage("https://passbook.mobile.evil.example/scan"));
        assertFalse(gate.scanPage("http://passbook.mobile/scan"));
        assertFalse(gate.scanPage("not a url"));
        assertFalse(gate.scanPage(null));
    }

    @Test public void pageStartedOpensAndResetCloses() {
        PageGate gate = new PageGate(DEV);
        assertFalse(gate.open());
        gate.accept("https://passbook.mobile/scan");
        assertTrue(gate.open());
        gate.accept("https://passbook.mobile/admin");
        assertFalse(gate.open());
        gate.pageStarted("https://passbook.mobile/scan/desk");
        assertTrue(gate.open());
        gate.reset();
        assertFalse(gate.open());
    }

    @Test public void eventsGoOnlyToTheConfiguredOrigin() {
        PageGate gate = new PageGate(DEV);
        gate.pageStarted("https://passbook.mobile/scan");
        assertTrue(gate.openFor("https://passbook.mobile"));
        assertFalse(gate.openFor(DEV));
        assertFalse(gate.openFor(""));
        assertFalse(gate.openFor(null));
        gate.pageStarted(DEV + "/scan");
        assertTrue(gate.openFor(DEV));
        assertFalse(gate.openFor("https://passbook.mobile"));
        gate.reset();
        assertFalse(gate.openFor(DEV));
    }
}
