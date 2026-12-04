package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import org.junit.Test;

public final class LinkRouterTest {
    private static final String PROD = "https://passbook.mobile";

    private static LinkRouter.Route route(String url) { return LinkRouter.route(url, PROD); }

    @Test public void scannerLinksLoadInTheApp() {
        assertEquals(LinkRouter.Route.LOAD, route("https://passbook.mobile/scan"));
        assertEquals(LinkRouter.Route.LOAD, route("https://passbook.mobile/scan#pair=ABC123"));
        assertEquals(LinkRouter.Route.LOAD, route("https://passbook.mobile/scan/operator?x=1"));
    }

    @Test public void theSignInReturnGoesToTheSignInHandler() {
        assertEquals(LinkRouter.Route.SIGN_IN_RETURN, route("https://passbook.mobile/auth/native/return?code=a&state=b"));
    }

    @Test public void linksForAnotherServerThanTheConfiguredOneAreNotLoadedHere() {
        assertEquals(LinkRouter.Route.BROWSER, LinkRouter.route("https://passbook.mobile/scan#pair=A", "https://wallet.plrs.im"));
        assertEquals(LinkRouter.Route.IGNORE, LinkRouter.route("https://passbook.mobile/auth/native/return?code=a&state=b", "https://wallet.plrs.im"));
    }

    @Test public void everythingElseGoesToTheBrowser() {
        assertEquals(LinkRouter.Route.BROWSER, route("https://passbook.mobile/admin"));
        assertEquals(LinkRouter.Route.BROWSER, route("https://passbook.mobile/scanner"));
        assertEquals(LinkRouter.Route.BROWSER, route("https://passbook.mobile/auth/native/start"));
        assertEquals(LinkRouter.Route.BROWSER, route("https://evil.example/scan"));
        assertEquals(LinkRouter.Route.BROWSER, route("https://sub.passbook.mobile/scan"));
        assertEquals(LinkRouter.Route.BROWSER, route("https://passbook.mobile:8443/scan"));
    }

    @Test public void scanLookAlikePathsAreNotScannerLinks() {
        for (String path : new String[] {"/scanner", "/scans", "/scanfoo", "/scan.html"}) {
            assertEquals(path, LinkRouter.Route.BROWSER, route("https://passbook.mobile" + path));
        }
    }

    @Test public void onlyTheDebugDevOriginIsRoutedBesideProduction() {
        String dev = "https://10.0.2.2:8443";
        assertEquals(LinkRouter.Route.LOAD, LinkRouter.route(dev + "/scan#pair=A", dev, dev));
        assertEquals(LinkRouter.Route.SIGN_IN_RETURN, LinkRouter.route(dev + "/auth/native/return?code=a&state=b", dev, dev));
        assertEquals(LinkRouter.Route.BROWSER, LinkRouter.route(dev + "/scan", PROD, dev));
        assertEquals(LinkRouter.Route.BROWSER, LinkRouter.route(dev + "/scan", dev, ""));
        assertEquals(LinkRouter.Route.IGNORE, LinkRouter.route(dev + "/auth/native/return?code=a&state=b", PROD, dev));
        assertEquals(LinkRouter.Route.BROWSER, LinkRouter.route("https://10.0.2.2:9000/scan", "https://10.0.2.2:9000", dev));
    }

    @Test public void nonHttpsAndMalformedLinksAreIgnored() {
        assertEquals(LinkRouter.Route.IGNORE, route(null));
        assertEquals(LinkRouter.Route.IGNORE, route(""));
        assertEquals(LinkRouter.Route.IGNORE, route("http://passbook.mobile/scan"));
        assertEquals(LinkRouter.Route.IGNORE, route("javascript:alert(1)"));
        assertEquals(LinkRouter.Route.IGNORE, route("intent://scan#Intent;end"));
        assertEquals(LinkRouter.Route.IGNORE, route("https://user@passbook.mobile/scan"));
    }

    @Test public void aColdStartOpensTheLinkThenAnUnseenManagedPairingLink() {
        String pair = "https://passbook.mobile/scan#pair=MANAGED";
        assertEquals("https://passbook.mobile/scan#pair=LINK",
            LinkRouter.choose("https://passbook.mobile/scan#pair=LINK", PROD, pair, ""));
        assertEquals(pair, LinkRouter.choose(null, PROD, pair, ""));
        assertNull(LinkRouter.choose(null, PROD, null, ""));
    }

    @Test public void aColdStartNeverOpensASignInReturnOrAnotherHost() {
        assertNull(LinkRouter.choose("https://passbook.mobile/auth/native/return?code=a&state=b", PROD, null, ""));
        assertNull(LinkRouter.choose("https://evil.example/scan", PROD, null, ""));
    }

    @Test public void aManagedPairingLinkOpensOncePerValue() {
        String pair = "https://passbook.mobile/scan#pair=MANAGED";
        assertEquals(pair, LinkRouter.choose(null, PROD, pair, ""));
        // The caller stores the hash of what it opened; the same value is then skipped.
        String seen = hash(pair);
        assertNull(LinkRouter.choose(null, PROD, pair, seen));
        assertEquals("https://passbook.mobile/scan#pair=NEXT",
            LinkRouter.choose(null, PROD, "https://passbook.mobile/scan#pair=NEXT", seen));
    }

    @Test public void aManagedPairingLinkForAnotherOriginIsSkipped() {
        assertNull(LinkRouter.choose(null, "https://wallet.plrs.im", "https://passbook.mobile/scan#pair=A", ""));
    }

    private static String hash(String value) {
        try {
            return new BigInteger(1, MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))).toString(16);
        } catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }

    @Test public void aLoadRouteDoesNothingWhileAWipeIsOwed() {
        assertEquals(LinkRouter.Route.IGNORE, LinkRouter.gate(LinkRouter.Route.LOAD, true, false));
        assertEquals(LinkRouter.Route.LOAD, LinkRouter.gate(LinkRouter.Route.LOAD, false, true));
    }

    @Test public void theBrowserRouteIsRefusedWhenScanOnly() {
        assertEquals(LinkRouter.Route.IGNORE, LinkRouter.gate(LinkRouter.Route.BROWSER, false, true));
        assertEquals(LinkRouter.Route.BROWSER, LinkRouter.gate(LinkRouter.Route.BROWSER, true, false));
        assertEquals(LinkRouter.Route.SIGN_IN_RETURN, LinkRouter.gate(LinkRouter.Route.SIGN_IN_RETURN, true, true));
    }
}
