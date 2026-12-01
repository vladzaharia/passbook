package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

/** The sign-in sequence with the browser, the cookie jar and the WebView replaced by fakes. */
public final class SignInHandlerTest {
    private static final String CODE = "c".repeat(43);

    private static final class Page implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        boolean listsSignIn = true;
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return 2; }
        @Override public boolean feature(String name) { return listsSignIn && name.equals("nativeSignIn"); }
        @Override public boolean isReady() { return true; }
    }

    private static final class Fake implements SignInPlatform {
        String browser = "com.example.browser";
        boolean authTab = true, launchWorks = true;
        final List<String> order = new ArrayList<>();
        String url, host, path;
        Boolean usedAuthTab;
        int launches, cleared;
        String binding;
        final List<String> exchanges = new ArrayList<>();
        Runnable timer;
        long now = 1000;
        @Override public String browser() { return browser; }
        @Override public boolean authTabSupported(String pkg) { return authTab; }
        @Override public boolean launch(String pkg, boolean tab, String u, String h, String p) {
            order.add("launch"); launches++; usedAuthTab = tab; url = u; host = h; path = p; return launchWorks;
        }
        @Override public void setBinding(String origin, String value) { order.add("bind"); binding = value; }
        @Override public void clearBinding(String origin) { cleared++; }
        @Override public void exchange(String origin, String form) { exchanges.add(origin + " " + form); }
        @Override public void schedule(Runnable task, long delayMs) { timer = task; }
        @Override public void cancel(Runnable task) { if (timer == task) timer = null; }
        @Override public long now() { return now; }
    }

    private Page page;
    private Fake fake;
    private SignInHandler.Store store;
    private SignInHandler handler;
    private ReaderContext ctx;

    @Before public void setUp() {
        page = new Page();
        fake = new Fake();
        store = new SignInHandler.Store();
        ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), new ReaderContext.Ui() {
            @Override public void notice(String text) { }
            @Override public void noticeColor(int color) { }
            @Override public void scanLabel(String text) { }
        });
        ctx.config = new ReaderConfig("https://passbook.mobile/scan", List.of("pass.im.plrs.wallet"), "", "");
        ctx.out = page;
        int[] counter = {0};
        handler = new SignInHandler(ctx, fake, store, size -> {
            byte[] bytes = new byte[size];
            Arrays.fill(bytes, (byte) ++counter[0]);
            return bytes;
        });
    }

    private static JSONObject signIn(String id, String next) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "op", "signIn");
        ReaderContext.put(json, "id", id);
        ReaderContext.put(json, "next", next);
        return json;
    }

    private void start() { handler.handle(signIn("s1", "/admin/passes?x=1"), page); }

    private Map<String, String> query() {
        Map<String, String> params = new HashMap<>();
        for (String pair : fake.url.substring(fake.url.indexOf('?') + 1).split("&")) {
            int eq = pair.indexOf('=');
            params.put(pair.substring(0, eq), pair.substring(eq + 1));
        }
        return params;
    }

    private String returnLink(String state) {
        return "https://passbook.mobile/auth/native/return?code=" + CODE + "&state=" + state;
    }

    private static String sha(String value) throws Exception {
        return Base64.getUrlEncoder().withoutPadding()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    private JSONObject last() { return page.sent.get(page.sent.size() - 1); }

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
        assertNull(fake.timer);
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

    @Test public void aReturnWithoutACodeFails() {
        start();
        assertTrue(handler.onReturn("https://passbook.mobile/auth/native/return?state=" + query().get("state")));
        assertEquals("failed", last().optString("outcome"));
        assertTrue(fake.exchanges.isEmpty());
    }

    @Test public void timeoutEndsTheFlowOnlyAtTheDeadline() {
        start();
        Runnable timer = fake.timer;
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
        assertTrue(handler.onReturn(returnLink(query().get("state"))));
        assertEquals(1, fake.exchanges.size());
    }

    @Test public void aWrongStateFailsAndNeverExchanges() {
        start();
        assertTrue(handler.onReturn(returnLink("x".repeat(24))));
        assertEquals("failed", last().optString("outcome"));
        assertEquals("STATE_MISMATCH", last().optString("code"));
        assertTrue(fake.exchanges.isEmpty());
        assertNull(store.current);
    }

    @Test public void aReturnWithNothingPendingIsIgnored() {
        assertFalse(handler.onReturn(returnLink("x".repeat(24))));
        assertTrue(fake.exchanges.isEmpty());
        assertTrue(page.sent.isEmpty());
    }

    @Test public void aReturnIsUsedOnce() {
        start();
        String link = returnLink(query().get("state"));
        assertTrue(handler.onReturn(link));
        assertFalse(handler.onReturn(link));
        assertEquals(1, fake.exchanges.size());
    }

    @Test public void aLinkFromAnotherOriginOrPathIsNotTheReturn() {
        start();
        String state = query().get("state");
        assertFalse(handler.onReturn("https://evil.example/auth/native/return?code=" + CODE + "&state=" + state));
        assertFalse(handler.onReturn("https://passbook.mobile/scan?code=" + CODE + "&state=" + state));
        assertNotNull(store.current);
        assertTrue(fake.exchanges.isEmpty());
    }

    @Test public void theHandoffCodeIsNotInAnyEvent() {
        start();
        handler.onReturn(returnLink("x".repeat(24)));
        for (JSONObject event : page.sent) assertFalse(event.toString().contains(CODE));
    }

    @Test public void ignoredWhenThePageDidNotListTheFeature() {
        page.listsSignIn = false;
        start();
        assertEquals(0, fake.launches);
        assertTrue(page.sent.isEmpty());
        assertNull(store.current);
    }

    @Test public void unavailableWithoutABrowserOrAnHttpsOrigin() {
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
        fake.timer = null;
        fake.now += 1000;
        handler.onCreate(null);
        assertNotNull(fake.timer);
    }
}
