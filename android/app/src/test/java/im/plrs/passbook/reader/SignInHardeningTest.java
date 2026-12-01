package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.junit.Test;

/** Forged returns, Custom Tab cancellation, the trusted origin and the binding cookie's lifetime. */
public final class SignInHardeningTest extends SignInFixture {
    private void startCustomTab() {
        fake.authTab = false;
        start();
    }

    private String state() { return query().get("state"); }

    @Test public void secretsAreInNoEvent() {
        startCustomTab();
        String verifier = store.current.verifier(), state = state(), binding = store.current.binding();
        handler.onReturn(returnLink("x".repeat(24)));
        handler.onReturn("https://passbook.mobile/auth/native/return?code=short&state=" + state);
        handler.onPause();
        handler.onResume();
        fake.task(SignInHandler.TAB_GRACE_MS).run();
        assertFalse(page.sent.isEmpty());
        for (var event : page.sent) {
            String text = event.toString();
            for (String secret : new String[] {verifier, state, binding, CODE}) assertFalse(text.contains(secret));
        }
    }

    @Test public void aForgedOrMalformedReturnLeavesThePendingFlowAlone() {
        startCustomTab();
        String state = state();
        String[] forged = {
            returnLink("x".repeat(24)),
            "https://passbook.mobile/auth/native/return?state=" + state,
            "https://passbook.mobile/auth/native/return?code=short&state=" + state,
            "https://passbook.mobile/auth/native/return?code=" + CODE + "&state=" + state + "&state=" + state,
            "https://passbook.mobile/auth/native/return?code=" + CODE + "&code=" + CODE + "&state=" + state,
            "https://passbook.mobile/auth/native/return",
        };
        for (String link : forged) assertTrue(link, handler.onReturn(link));
        assertNotNull(store.current);
        assertTrue(page.sent.isEmpty());
        assertTrue(fake.exchanges.isEmpty());
        assertEquals(0, fake.cleared);
        assertTrue(handler.onReturn(returnLink(state)));
        assertEquals(1, fake.exchanges.size());
        assertNull(store.current);
    }

    @Test public void aReturnLinkWhileTheAuthTabIsOpenIsIgnored() {
        start();
        assertTrue(handler.onReturn(returnLink(state())));
        assertNotNull(store.current);
        assertTrue(fake.exchanges.isEmpty());
    }

    @Test public void returnLinksAreMatchedOnTheNormalisedOrigin() {
        startCustomTab();
        String state = state();
        assertFalse(handler.onReturn("https://user@passbook.mobile/auth/native/return?code=" + CODE + "&state=" + state));
        assertFalse(handler.onReturn("https://passbook.mobile:8443/auth/native/return?code=" + CODE + "&state=" + state));
        assertNotNull(store.current);
        assertTrue(handler.onReturn("https://PASSBOOK.mobile:443/auth/native/return?code=" + CODE + "&state=" + state));
        assertEquals(1, fake.exchanges.size());
    }

    @Test public void aClosedCustomTabWithoutAReturnEndsCancelledAfterAShortGrace() {
        startCustomTab();
        handler.onPause();
        handler.onResume();
        Runnable grace = fake.task(SignInHandler.TAB_GRACE_MS);
        assertNotNull(grace);
        assertNotNull(store.current);
        grace.run();
        assertEquals("cancelled", last().optString("outcome"));
        assertEquals("s1", last().optString("id"));
        assertNull(store.current);
        assertEquals(1, fake.cleared);
        handler.handle(signIn("s2", "/scan"), page);
        assertEquals(2, fake.launches);
        assertNotNull(store.current);
    }

    @Test public void theLinkArrivingDuringTheGraceKeepsTheFlow() {
        startCustomTab();
        handler.onPause();
        handler.onResume();
        Runnable grace = fake.task(SignInHandler.TAB_GRACE_MS);
        assertTrue(handler.onReturn(returnLink(state())));
        assertNull(fake.task(SignInHandler.TAB_GRACE_MS));
        grace.run();
        assertTrue(page.sent.isEmpty());
        assertEquals(1, fake.exchanges.size());
    }

    @Test public void aResumeWithoutTheTabHavingBeenShownDoesNotCancel() {
        startCustomTab();
        handler.onResume();
        assertNull(fake.task(SignInHandler.TAB_GRACE_MS));
        assertNotNull(store.current);
    }

    @Test public void aNewSignInReplacesAClosedCustomTabButNotOneStillOpening() {
        startCustomTab();
        handler.handle(signIn("s2", "/scan"), page);
        assertEquals("failed", last().optString("outcome"));
        assertEquals(1, fake.launches);
        handler.onPause();
        handler.handle(signIn("s3", "/scan"), page);
        assertEquals(2, fake.launches);
        assertEquals("s3", store.current.id());
        boolean cancelled = false;
        for (var event : page.sent) cancelled |= "s1".equals(event.optString("id")) && "cancelled".equals(event.optString("outcome"));
        assertTrue(cancelled);
    }

    @Test public void onlyProductionAndTheDebugDevOriginCanSignIn() {
        ctx.config = new ReaderConfig("https://wallet.plrs.im/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of(), handler.features());
        start();
        assertEquals("unavailable", last().optString("outcome"));
        assertEquals(0, fake.launches);

        ctx.config = new ReaderConfig("https://10.0.2.2:8443/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of(), handler.features());
        SignInHandler dev = newHandler("https://10.0.2.2:8443");
        assertEquals(List.of("nativeSignIn"), dev.features());
        dev.handle(signIn("s1", "/scan"), page);
        assertFalse("a dev origin cannot verify an Auth Tab redirect", fake.usedAuthTab);
        assertTrue(fake.url.startsWith("https://10.0.2.2:8443/auth/native/start?"));

        ctx.config = new ReaderConfig("https://passbook.mobile/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of("nativeSignIn"), handler.features());
        ctx.config = null;
        assertEquals(List.of(), handler.features());
    }

    @Test public void aWebLoginLinkStartsTheSameSignInUnderTheShellId() {
        handler.startFromShell(new NavigationPolicy.SignInRequest("/admin", true, true));
        assertEquals(1, fake.launches);
        assertEquals(SignInHandler.SHELL_ID, store.current.id());
        assertEquals("%2Fadmin", query().get("next"));
        assertEquals("1", query().get("step_up"));
        assertEquals("login", query().get("prompt"));
        handler.onAuthTab(SignInPlatform.Ended.CANCELLED, null);
        assertEquals(SignInHandler.SHELL_ID, last().optString("id"));
        assertEquals("cancelled", last().optString("outcome"));
    }

    @Test public void aWebLoginLinkOnAnUntrustedOriginReportsUnavailable() {
        ctx.config = new ReaderConfig("https://wallet.plrs.im/scan", List.of("pass.im.plrs.wallet"), "", "");
        handler.startFromShell(new NavigationPolicy.SignInRequest("/scan", false, false));
        assertEquals(SignInHandler.SHELL_ID, last().optString("id"));
        assertEquals("unavailable", last().optString("outcome"));
        assertEquals(0, fake.launches);
        assertNull(store.current);
    }

    @Test public void theTrustedOriginRules() {
        assertTrue(TrustedOrigin.isTrusted("https://passbook.mobile", ""));
        assertFalse(TrustedOrigin.isTrusted("https://10.0.2.2:8443", ""));
        assertTrue(TrustedOrigin.isTrusted("https://10.0.2.2:8443", "https://10.0.2.2:8443"));
        assertFalse(TrustedOrigin.isTrusted("", ""));
        assertFalse(TrustedOrigin.isTrusted(null, ""));
        assertFalse(TrustedOrigin.isTrusted("https://passbook.mobile.evil.example", "https://10.0.2.2:8443"));
    }

    @Test public void noWebViewToExchangeInFailsTheFlow() {
        startCustomTab();
        fake.exchangeWorks = false;
        assertTrue(handler.onReturn(returnLink(state())));
        assertEquals("failed", last().optString("outcome"));
        assertEquals(1, fake.cleared);
        assertNull(store.current);
    }

    @Test public void theBindingCookieIsClearedWhenTheExchangePageEnds() {
        start();
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, returnLink(state()));
        assertEquals(0, fake.cleared);
        handler.onPageEnded();
        assertEquals("a page that ended before the exchange began is not the exchange", 0, fake.cleared);
        handler.onPageStarted();
        handler.onPageEnded();
        assertEquals(1, fake.cleared);
        assertNull(fake.task(SignInHandler.CLEAR_AFTER_MS));
        handler.onPageStarted();
        handler.onPageEnded();
        assertEquals(1, fake.cleared);
    }

    @Test public void theBindingCookieIsClearedEvenIfNoPageEventArrives() {
        start();
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, returnLink(state()));
        Runnable clear = fake.task(SignInHandler.CLEAR_AFTER_MS);
        assertNotNull(clear);
        clear.run();
        assertEquals(1, fake.cleared);
    }
}
