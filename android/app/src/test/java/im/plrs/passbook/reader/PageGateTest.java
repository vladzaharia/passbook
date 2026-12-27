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

    @Test public void aLockedSubframeIsAScanPathDataOrBlob() {
        String app = "https://passbook.mobile";
        assertTrue(WebSurface.subframeAllowed(app + "/scan/frame", app, "/scan/frame"));
        assertTrue(WebSurface.subframeAllowed("data:text/html,x", app, null));
        assertTrue(WebSurface.subframeAllowed("blob:https://passbook.mobile/1", app, "/1"));
        assertFalse(WebSurface.subframeAllowed(app + "/admin", app, "/admin"));
        assertFalse(WebSurface.subframeAllowed(app + "/scanner", app, "/scanner"));
        assertFalse(WebSurface.subframeAllowed("https://evil.example/scan", app, "/scan"));
        assertFalse(WebSurface.subframeAllowed(ReaderConfig.LOCAL_ORIGIN + "/scan", app, "/scan"));
    }

    @Test public void trustedPageIsAnyPathOnTheConfiguredTrustedOrigin() {
        PageGate gate = new PageGate("");
        assertFalse(gate.trustedPage());
        gate.pageStarted("https://passbook.mobile/admin/x");
        assertTrue(gate.trustedPage());
        assertTrue(gate.trustedPage("https://passbook.mobile"));
        assertFalse(gate.trustedPage("https://wallet.plrs.im"));
        assertFalse(gate.trustedPage(null));
        gate.pageStarted("https://evil.example/admin");
        assertFalse(gate.trustedPage());
        gate.pageStarted("https://passbook.mobile/admin");
        gate.reset();
        assertFalse(gate.trustedPage());
        assertFalse(new PageGate("").scanPage("https://10.0.2.2:8443/scan"));
        PageGate dev = new PageGate(DEV);
        dev.pageStarted(DEV + "/admin");
        assertTrue(dev.trustedPage(DEV));
    }

    @Test public void liveUrlMustAlsoBeTheScanner() {
        PageGate gate = new PageGate(DEV);
        String[] url = {"https://passbook.mobile/admin"};
        gate.live(() -> url[0]);
        gate.pageStarted("https://passbook.mobile/scan");
        assertFalse("navigation to /scan started but the old page is still live", gate.open());
        url[0] = "https://passbook.mobile/scan";
        assertTrue(gate.open());
        url[0] = "https://evil.example/scan";
        assertFalse(gate.open());
        url[0] = null;
        assertFalse(gate.open());
        url[0] = "https://passbook.mobile/scan/desk";
        gate.pageStarted("https://passbook.mobile/admin");
        assertFalse("the recorded start is not the scanner", gate.open());
    }

    @Test public void trustedPageNeedsTheLiveUrlOnTheConfiguredOriginToo() {
        PageGate gate = new PageGate(DEV);
        String origin = "https://passbook.mobile";
        String[] url = {"https://evil.example/landing"};
        gate.live(() -> url[0]);
        gate.pageStarted(origin + "/admin");
        assertFalse("navigation to a trusted page started but the untrusted page is still live", gate.trustedPage(origin));
        url[0] = origin + "/admin";
        assertTrue(gate.trustedPage(origin));
        url[0] = "https://wallet.plrs.im/admin";
        assertFalse("the live page is trusted but not the configured origin", gate.trustedPage(origin));
        url[0] = null;
        assertFalse(gate.trustedPage(origin));
        url[0] = origin + "/admin";
        gate.pageStarted("https://evil.example/admin");
        assertFalse("the recorded start is untrusted", gate.trustedPage(origin));
    }

    @Test public void eventsNeedTheLiveUrlOnTheConfiguredScanner() {
        PageGate gate = new PageGate(DEV);
        String origin = "https://passbook.mobile";
        String[] url = {origin + "/scan"};
        gate.live(() -> url[0]);
        gate.pageStarted(origin + "/scan");
        assertTrue(gate.openFor(origin));
        url[0] = "https://evil.example/scan";
        assertFalse("untrusted live origin", gate.openFor(origin));
        url[0] = origin + "/admin";
        assertFalse("trusted live page that is not the scanner", gate.openFor(origin));
        url[0] = "https://wallet.plrs.im/scan";
        assertFalse("trusted scanner on another origin", gate.openFor(origin));
        url[0] = null;
        assertFalse(gate.openFor(origin));
        url[0] = origin + "/scan/desk";
        assertTrue(gate.openFor(origin));
    }

    @Test public void inboundCapCountsUtf8BytesNotChars() {
        assertTrue(WebSurface.withinInboundCap("a".repeat(17408)));
        assertFalse(WebSurface.withinInboundCap("a".repeat(17409)));
        assertTrue(WebSurface.withinInboundCap("\u00e9".repeat(8704))); // 17408 bytes in 8704 chars
        assertFalse(WebSurface.withinInboundCap("\u00e9".repeat(8705)));
        assertTrue(WebSurface.withinInboundCap("\u20ac".repeat(5802) + "ab")); // 3 bytes each: 17406 + 2
        assertFalse(WebSurface.withinInboundCap("\u20ac".repeat(5802) + "abc"));
        assertTrue(WebSurface.withinInboundCap("\ud83d\ude00".repeat(4352))); // 4 bytes per pair: 17408
        assertFalse(WebSurface.withinInboundCap("\ud83d\ude00".repeat(4353)));
        assertTrue(WebSurface.withinInboundCap(""));
        assertFalse(WebSurface.withinInboundCap(null));
    }

    @Test public void holderDocumentMustMatchTheBoundPassAndTheCurrentPath() {
        String origin = "https://passbook.mobile";
        PageGate gate = new PageGate("");
        String[] live = { origin + "/passes/pass-a" };
        gate.live(() -> live[0]);
        gate.pageStarted(live[0]);
        assertTrue(gate.holderFor(origin, "pass-a"));
        assertFalse(gate.holderFor(origin, "pass-b"));
        assertFalse(gate.holderFor(origin, null));
        assertFalse(gate.holderFor(origin, "../pass-a"));
        for (String path : new String[] {"/passes/pass-a/", "/passes/%70ass-a", "/account",
                                         "/passes/pass-b", "/admin/passes/pass-a"}) {
            live[0] = origin + path;
            assertFalse(gate.holderFor(origin, "pass-a"));
        }
        live[0] = origin + "/account";
        gate.pageStarted(live[0]);
        assertTrue(gate.holderFor(origin, "pass-a"));
        live[0] = "https://wallet.plrs.im/account";
        assertFalse(gate.holderFor(origin, "pass-a"));
        gate.reset();
        assertFalse(gate.holderFor(origin, "pass-a"));
    }
}
