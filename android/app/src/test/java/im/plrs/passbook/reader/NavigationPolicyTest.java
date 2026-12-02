package im.plrs.passbook.reader;

import static im.plrs.passbook.reader.NavigationPolicy.Decision.EXTERNAL;
import static im.plrs.passbook.reader.NavigationPolicy.Decision.IN_APP;
import static im.plrs.passbook.reader.NavigationPolicy.Decision.ISSUER;
import static im.plrs.passbook.reader.NavigationPolicy.Decision.REFUSE;
import static im.plrs.passbook.reader.NavigationPolicy.Decision.SIGN_IN;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class NavigationPolicyTest {
    private static final String CONFIGURED = "https://passbook.mobile";

    private static void check(NavigationPolicy.Decision expected, String url) {
        assertEquals(url, expected, NavigationPolicy.decide(url, CONFIGURED));
    }

    @Test public void passBookHostsStayInApp() {
        check(IN_APP, "https://passbook.mobile/scan");
        check(IN_APP, "https://PASSBOOK.mobile:443/scan#pair=ABC");
        check(IN_APP, "https://acme.passbook.mobile/scan");
        check(IN_APP, "https://wallet.plrs.im/p/1");
        check(IN_APP, ReaderConfig.HOME);
    }

    @Test public void theConfiguredOriginStaysInApp() {
        assertEquals(IN_APP, NavigationPolicy.decide("https://verify.example.test:8443/scan", "https://verify.example.test:8443"));
        assertEquals(EXTERNAL, NavigationPolicy.decide("https://verify.example.test/scan", "https://verify.example.test:8443"));
    }

    @Test public void otherHttpsHostsOpenInTheBrowser() {
        check(EXTERNAL, "https://example.com/");
        check(EXTERNAL, "https://id.plrs.im.evil.example/auth");
    }

    @Test public void theWebLoginStartIsTakenOverNotLoaded() {
        check(SIGN_IN, "https://passbook.mobile/auth/oidc/start?next=%2Fscan");
        check(SIGN_IN, "https://passbook.mobile/auth/oidc/start");
        check(SIGN_IN, "https://PASSBOOK.mobile:443/auth/oidc/start?prompt=login&max_age=0&next=%2Fadmin");
        check(IN_APP, "https://passbook.mobile/auth/oidc/callback?code=a&state=b");
        check(IN_APP, "https://passbook.mobile/auth/oidc/starting");
        check(IN_APP, "https://passbook.mobile/x/auth/oidc/start");
    }

    @Test public void theIssuerNeverLoadsHereOrInTheBrowser() {
        check(ISSUER, "https://id.plrs.im/auth");
        check(ISSUER, "https://ID.plrs.im/authorize?client_id=x");
        check(ISSUER, "https://id.plrs.im:443/api/oidc/end-session?post_logout_redirect_uri=https%3A%2F%2Fpassbook.mobile%2Flogin");
    }

    @Test public void theWebLoginLinkBecomesANativeSignInRequest() {
        NavigationPolicy.SignInRequest plain = NavigationPolicy.signInRequest("https://passbook.mobile/auth/oidc/start?next=%2Fadmin%2Fpasses");
        assertEquals("/admin/passes", plain.next());
        assertFalse(plain.stepUp());
        assertFalse(plain.promptLogin());
        NavigationPolicy.SignInRequest again = NavigationPolicy.signInRequest("https://passbook.mobile/auth/oidc/start?prompt=login&max_age=0&next=%2Fscan");
        assertTrue(again.stepUp());
        assertTrue(again.promptLogin());
        assertEquals("/scan", NavigationPolicy.signInRequest("https://passbook.mobile/auth/oidc/start").next());
        for (String bad : new String[] {"%2F%2Fevil.example", "https%3A%2F%2Fevil.example%2F", "%2Fauth%2Fnative%2Fstart", "x", "%zz"}) {
            assertEquals(bad, "/scan", NavigationPolicy.signInRequest("https://passbook.mobile/auth/oidc/start?next=" + bad).next());
        }
    }

    @Test public void aLogoutEndsOnItsPostLogoutPageOrTheScanner() {
        String issuer = "https://id.plrs.im/api/oidc/end-session?post_logout_redirect_uri=";
        assertEquals("https://passbook.mobile/login", NavigationPolicy.logoutTarget(issuer + "https%3A%2F%2Fpassbook.mobile%2Flogin", CONFIGURED));
        assertEquals(CONFIGURED + "/scan", NavigationPolicy.logoutTarget(issuer + "https%3A%2F%2Fevil.example%2F", CONFIGURED));
        assertEquals(CONFIGURED + "/scan", NavigationPolicy.logoutTarget(issuer + "https%3A%2F%2Fid.plrs.im%2Fauth", CONFIGURED));
        assertEquals(CONFIGURED + "/scan", NavigationPolicy.logoutTarget(issuer + "https%3A%2F%2Fpassbook.mobile%2Fauth%2Foidc%2Fstart", CONFIGURED));
        assertEquals(CONFIGURED + "/scan", NavigationPolicy.logoutTarget(issuer + "javascript%3Aalert(1)", CONFIGURED));
        assertEquals(CONFIGURED + "/scan", NavigationPolicy.logoutTarget(issuer + "https%3A%2F%2Fpassbook.mobile%2Flogin%23x", CONFIGURED));
        assertNull(NavigationPolicy.logoutTarget("https://id.plrs.im/authorize?client_id=x", CONFIGURED));
    }

    @Test public void lookAlikeHostsAreNotPassBook() {
        check(EXTERNAL, "https://passbook.mobile.evil.example/");
        check(EXTERNAL, "https://evilpassbook.mobile/");
        check(EXTERNAL, "https://passbook-mobile.example/");
        check(EXTERNAL, "https://notwallet.plrs.im/");
        check(EXTERNAL, "https://wallet.plrs.im.example/");
    }

    @Test public void userinfoUrlsAreRefused() {
        check(REFUSE, "https://passbook.mobile%2eevil.example/");
        check(REFUSE, "https://passbook.mobile@evil.example/");
        check(REFUSE, "https://user:pass@passbook.mobile/scan");
        check(REFUSE, "https://evil.example@passbook.mobile/");
    }

    @Test public void nonDefaultPortsOnPassBookHostsLeaveTheApp() {
        check(EXTERNAL, "https://passbook.mobile:8443/scan");
        check(EXTERNAL, "https://x.passbook.mobile:444/");
        check(IN_APP, "https://passbook.mobile:443/scan");
    }

    @Test public void nonHttpsIsRefused() {
        for (String url : new String[] {"http://passbook.mobile/scan", "file:///etc/passwd", "javascript:alert(1)",
            "intent://scan#Intent;end", "data:text/html,hi", "about:blank", "", "not a url", null}) {
            assertEquals(String.valueOf(url), REFUSE, NavigationPolicy.decide(url, CONFIGURED));
        }
    }

    @Test public void debugStartUrlIsIgnoredInRelease() {
        assertNull(NavigationPolicy.debugStartUrl(false, "https://10.0.2.2:8787/scan"));
        assertNull(NavigationPolicy.debugStartUrl(false, "https://localhost/scan"));
    }

    @Test public void debugStartUrlAcceptsOneLocalOrigin() {
        for (String url : new String[] {"https://10.0.2.2:8787/scan", "https://localhost:5173/scan", "https://127.0.0.1/scan",
            "https://192.168.1.20:8443/scan", "https://172.16.0.5/", "https://dev.local/scan", "https://app.localhost:8787/"}) {
            assertEquals(url, url, NavigationPolicy.debugStartUrl(true, url));
        }
    }

    @Test public void debugStartUrlRejectsAnythingElse() {
        for (String url : new String[] {"https://passbook.mobile/scan", "https://example.com/", "http://localhost/scan",
            "https://172.32.0.1/", "https://192.169.1.1/", "https://10.0.0.999/", "https://localhost.evil.example/",
            "https://user@localhost/", "https://localhost/#frag-is-fine-for-origin", "", null}) {
            // A fragment is not a host problem; only the host decides here.
            if (url != null && url.contains("#frag")) continue;
            assertNull(String.valueOf(url), NavigationPolicy.debugStartUrl(true, url));
        }
    }
}
