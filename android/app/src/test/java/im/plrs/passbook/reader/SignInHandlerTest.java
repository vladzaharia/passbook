package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.List;
import java.util.Map;
import org.json.JSONObject;
import org.junit.Test;

public final class SignInHandlerTest extends SignInFixture {
    @Test public void advertisesNativeSignIn() {
        assertEquals(List.of("nativeSignIn"), handler.features());
        assertTrue(handler.ops().contains("signIn"));
    }

    @Test public void authTabHappyPathExchangesInTheWebViewWithTheVerifier() throws Exception {
        start();
        assertEquals(List.of("bind", "launch"), fake.order);
        assertTrue(fake.usedAuthTab);
        assertEquals("passbook.mobile", fake.host);
        assertEquals("/auth/native/return", fake.path);
        assertTrue(fake.url.startsWith("https://passbook.mobile/auth/native/start?"));
        Map<String, String> params = query();
        assertEquals("android", params.get("platform"));
        assertEquals("%2Fadmin%2Fpasses%3Fx%3D1", params.get("next"));
        assertEquals(sha(fake.binding), params.get("bind"));
        assertFalse(params.containsKey("step_up"));
        assertNotNull(store.current);

        handler.onAuthTab(SignInPlatform.Ended.RETURNED, returnLink(params.get("state")));

        assertEquals(1, fake.exchanges.size());
        String[] sent = fake.exchanges.get(0).split(" ");
        assertEquals("https://passbook.mobile", sent[0]);
        String verifier = sent[1].substring(sent[1].indexOf("&verifier=") + "&verifier=".length());
        assertEquals(43, verifier.length());
        assertEquals(sha(verifier), params.get("challenge"));
        assertEquals("code=" + CODE + "&verifier=" + verifier, sent[1]);
        assertTrue(page.sent.isEmpty());
        assertNull(store.current);
        assertNull(fake.task(SignInHandler.TIMEOUT_MS));
    }

    @Test public void customTabFallbackFinishesThroughTheAppLink() {
        fake.authTab = false;
        handler.handle(signIn("s1", "/scan"), page);
        assertFalse(fake.usedAuthTab);
        assertTrue(handler.onReturn(returnLink(query().get("state"))));
        assertEquals(1, fake.exchanges.size());
        assertNull(store.current);
    }

    @Test public void stepUpAndPromptAreForwarded() {
        JSONObject message = signIn("s1", "/scan");
        ReaderContext.put(message, "stepUp", true);
        ReaderContext.put(message, "prompt", "login");
        handler.handle(message, page);
        assertEquals("1", query().get("step_up"));
        assertEquals("login", query().get("prompt"));
    }

    @Test public void cancelReportsCancelledAndClearsTheBinding() {
        start();
        handler.onAuthTab(SignInPlatform.Ended.CANCELLED, null);
        assertEquals("signInEnded", last().optString("event"));
        assertEquals("s1", last().optString("id"));
        assertEquals("cancelled", last().optString("outcome"));
        assertFalse(last().has("code"));
        assertEquals(1, fake.cleared);
        assertNull(store.current);
        assertTrue(fake.exchanges.isEmpty());
    }

    @Test public void unverifiedLinkAndErrorsAreFailures() {
        start();
        handler.onAuthTab(SignInPlatform.Ended.UNVERIFIED, null);
        assertEquals("failed", last().optString("outcome"));
        assertEquals("LINK_UNVERIFIED", last().optString("code"));
        start();
        handler.onAuthTab(SignInPlatform.Ended.FAILED, null);
        assertEquals("failed", last().optString("outcome"));
        assertFalse(last().has("code"));
        start();
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, "https://passbook.mobile/elsewhere");
        assertEquals("failed", last().optString("outcome"));
        assertNull(store.current);
    }

    @Test public void anAuthTabReturnWithoutACodeOrWithAWrongStateFailsTheFlow() {
        start();
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, "https://passbook.mobile/auth/native/return?state=" + query().get("state"));
        assertEquals("failed", last().optString("outcome"));
        start();
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, returnLink("x".repeat(24)));
        assertEquals("failed", last().optString("outcome"));
        assertEquals("STATE_MISMATCH", last().optString("code"));
        start();
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, null);
        assertEquals("failed", last().optString("outcome"));
        assertTrue(fake.exchanges.isEmpty());
        assertNull(store.current);
    }

    @Test public void timeoutEndsTheFlowOnlyAtTheDeadline() {
        start();
        Runnable timer = fake.task(SignInHandler.TIMEOUT_MS);
        assertNotNull(timer);
        fake.now += SignInHandler.TIMEOUT_MS - 1;
        timer.run();
        assertNotNull(store.current);
        fake.now += 1;
        timer.run();
        assertEquals("failed", last().optString("outcome"));
        assertNull(store.current);
    }

    @Test public void aSecondSignInIsRefusedAndTheFirstContinues() {
        start();
        handler.handle(signIn("s2", "/scan"), page);
        assertEquals("s2", last().optString("id"));
        assertEquals("failed", last().optString("outcome"));
        assertEquals(1, fake.launches);
        assertEquals("s1", store.current.id());
        handler.onAuthTab(SignInPlatform.Ended.RETURNED, returnLink(query().get("state")));
        assertEquals(1, fake.exchanges.size());
    }

    @Test public void aReturnWithNothingPendingIsIgnored() {
        assertFalse(handler.onReturn(returnLink("x".repeat(24))));
        assertTrue(fake.exchanges.isEmpty());
        assertTrue(page.sent.isEmpty());
    }

    @Test public void aReturnIsUsedOnce() {
        fake.authTab = false;
        start();
        String link = returnLink(query().get("state"));
        assertTrue(handler.onReturn(link));
        assertFalse(handler.onReturn(link));
        assertEquals(1, fake.exchanges.size());
    }

    @Test public void aLinkFromAnotherOriginOrPathIsNotTheReturn() {
        fake.authTab = false;
        start();
        String state = query().get("state");
        assertFalse(handler.onReturn("https://evil.example/auth/native/return?code=" + CODE + "&state=" + state));
        assertFalse(handler.onReturn("https://passbook.mobile/scan?code=" + CODE + "&state=" + state));
        assertNotNull(store.current);
        assertTrue(fake.exchanges.isEmpty());
    }

    @Test public void ignoredWhenThePageDidNotListTheFeature() {
        page.listsSignIn = false;
        start();
        assertEquals(0, fake.launches);
        assertTrue(page.sent.isEmpty());
        assertNull(store.current);
    }

    @Test public void unavailableWithoutABrowserOrATrustedOrigin() {
        fake.browser = null;
        start();
        assertEquals("unavailable", last().optString("outcome"));
        assertEquals("NO_BROWSER", last().optString("code"));
        fake.browser = "com.example.browser";
        ctx.config = new ReaderConfig("", List.of("pass.im.plrs.wallet"), "", "");
        start();
        assertEquals("unavailable", last().optString("outcome"));
        assertFalse(last().has("code"));
        assertEquals(0, fake.launches);
        assertNull(store.current);
    }

    @Test public void aBrowserThatCannotStartEndsTheFlow() {
        fake.launchWorks = false;
        start();
        assertEquals("unavailable", last().optString("outcome"));
        assertEquals("NO_BROWSER", last().optString("code"));
        assertNull(store.current);
        assertEquals(1, fake.cleared);
    }

    @Test public void nextMustBeAnInAppPathOutsideAuth() {
        for (String bad : new String[] {"", "scan", "//evil.example", "/\\evil", "/auth/native/start", "/auth", "/a\nb", "/" + "x".repeat(512)}) {
            handler.handle(signIn("s1", bad), page);
            assertEquals(bad, "failed", last().optString("outcome"));
        }
        assertEquals(0, fake.launches);
        assertTrue(SignInHandler.validNext("/admin/passes?x=1"));
        assertTrue(SignInHandler.validNext("/authors"));
    }

    @Test public void aRecreatedActivityRearmsTheTimeoutForAPendingFlow() {
        start();
        fake.tasks.clear();
        fake.now += 1000;
        handler.onCreate(null);
        assertEquals(1, fake.tasks.size());
        assertEquals(SignInHandler.TIMEOUT_MS - 1000, (long) fake.tasks.values().iterator().next());
    }
}
