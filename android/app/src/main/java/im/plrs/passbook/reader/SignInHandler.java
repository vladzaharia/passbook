package im.plrs.passbook.reader;

import android.util.Log;
import androidx.activity.ComponentActivity;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.function.IntFunction;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * Native sign-in (feature nativeSignIn, op signIn). The system browser signs the person in; the WebView, which holds
 * the binding cookie, exchanges the one-time code the server hands back. The PKCE verifier, state and binding value
 * live in {@link Store}: process memory. The binding value is also in the WebView's cookie store as a short-lived
 * cookie (Max-Age; this app never flushes it to disk) and is cleared once the exchange page has loaded. Logs carry
 * codes only, never the code, state or verifier. Only the production origin, or the debug build's dev origin
 * ({@link TrustedOrigin}), can sign in.
 */
final class SignInHandler implements BridgeHandler {
    static final String FEATURE = "nativeSignIn";
    static final String RETURN_PATH = "/auth/native/return";
    /** The id of a sign-in the shell started for a web login link. */
    static final String SHELL_ID = "shell";
    /** The server's flow lifetime; a sign-in that has not come back by then is over. */
    static final long TIMEOUT_MS = 10 * 60 * 1000;
    /** After the activity returns from a closed Custom Tab, the App Link may still be on its way. */
    static final long TAB_GRACE_MS = 1500;
    /** How long the binding cookie may outlive the exchange request if no page event clears it first. */
    static final long CLEAR_AFTER_MS = 30_000;
    private static final String START_PATH = "/auth/native/start";
    private static final Pattern CODE = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final Pattern STATE = Pattern.compile("[A-Za-z0-9_-]{22,64}");

    record Flow(String id, String verifier, String state, String binding, String origin, long deadline, boolean customTab) {}

    /** The one pending sign-in. A process-wide instance outlives the activity; process death ends the flow. */
    static final class Store {
        volatile Flow current;
        /** The Custom Tab took the screen: the activity paused with the flow pending. */
        volatile boolean tabShown;
    }
    static final Store PROCESS = new Store();

    private final ReaderContext ctx;
    private final SignInPlatform platform;
    private final Store store;
    private final IntFunction<byte[]> random;
    private final String devOrigin;
    private final Runnable expire = this::expire;
    private final Runnable tabGrace = this::tabGrace;
    private final Runnable clearExchanged = this::clearExchanged;
    /** The origin whose binding cookie waits for the exchange page to finish loading. */
    private String exchanged;
    private boolean exchangeLoading;

    SignInHandler(ReaderContext ctx) {
        this(ctx, new AndroidSignIn(ctx), PROCESS, size -> {
            byte[] bytes = new byte[size];
            new SecureRandom().nextBytes(bytes);
            return bytes;
        });
    }

    SignInHandler(ReaderContext ctx, SignInPlatform platform, Store store, IntFunction<byte[]> random) {
        this(ctx, platform, store, random, BuildConfig.DEV_ORIGIN);
    }

    SignInHandler(ReaderContext ctx, SignInPlatform platform, Store store, IntFunction<byte[]> random, String devOrigin) {
        this.ctx = ctx; this.platform = platform; this.store = store; this.random = random; this.devOrigin = devOrigin;
    }

    @Override public Set<String> ops() { return Set.of("signIn"); }

    /** Only listed when the configured origin can complete sign-in: the page must not offer what cannot work. */
    @Override public List<String> features() {
        return ctx.config != null && TrustedOrigin.isTrusted(ctx.config.origin(), devOrigin) ? List.of(FEATURE) : List.of();
    }

    @Override public void onCreate(ComponentActivity activity) {
        platform.register(activity, this::onAuthTab);
        Flow pending = store.current;
        if (pending != null) platform.schedule(expire, Math.max(0, pending.deadline() - platform.now()));
    }

    @Override public void onDestroy() {
        platform.cancel(expire); platform.cancel(tabGrace); platform.cancel(clearExchanged);
    }

    @Override public void onPause() {
        Flow flow = store.current;
        if (flow != null && flow.customTab()) store.tabShown = true;
    }

    /** Back from a Custom Tab with the flow still pending: give the link a moment to arrive, then call it cancelled. */
    @Override public void onResume() {
        Flow flow = store.current;
        if (flow != null && flow.customTab() && store.tabShown) {
            platform.cancel(tabGrace);
            platform.schedule(tabGrace, TAB_GRACE_MS);
        }
    }

    @Override public void onPageStarted() { if (exchanged != null) exchangeLoading = true; }
    @Override public void onPageEnded() { if (exchanged != null && exchangeLoading) clearExchanged(); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (!reply.feature(FEATURE)) return;
        String id = message.optString("id");
        if (id.isEmpty() || id.length() > 100) return;
        start(id, message.optString("next"), message.optBoolean("stepUp"), "login".equals(message.optString("prompt")));
    }

    /**
     * The page followed a web login link (the OIDC start) and the shell cancelled it: the same sign-in, started here.
     * The page has no id to wait on, so the outcome event carries {@link #SHELL_ID}.
     */
    void startFromShell(NavigationPolicy.SignInRequest request) {
        start(SHELL_ID, request.next(), request.stepUp(), request.promptLogin());
    }

    private void start(String id, String next, boolean stepUp, boolean promptLogin) {
        if (!validNext(next)) { end(id, "failed", null); return; }
        Flow pending = store.current;
        // A Custom Tab that was shown and closed has no result signal of its own: a new request replaces it.
        if (pending != null && pending.customTab() && store.tabShown) { finish(pending, "cancelled", null); pending = null; }
        if (pending != null) { end(id, "failed", null); return; }
        String origin = ctx.config.origin();
        if (!TrustedOrigin.isTrusted(origin, devOrigin)) { end(id, "unavailable", null); return; }
        String browser = platform.browser();
        if (browser == null) { end(id, "unavailable", "NO_BROWSER"); return; }
        // Auth Tab redirect verification needs the origin's asset links, so only production uses it.
        boolean authTab = TrustedOrigin.isProduction(origin) && platform.authTabSupported(browser);
        String verifier = token(32), state = token(18), binding = token(32);
        String url = origin + START_PATH + "?challenge=" + sha256(verifier) + "&state=" + state
            + "&platform=android&bind=" + sha256(binding) + "&next=" + encode(next)
            + (stepUp ? "&step_up=1" : "") + (promptLogin ? "&prompt=login" : "");
        Flow flow = new Flow(id, verifier, state, binding, origin, platform.now() + TIMEOUT_MS, !authTab);
        platform.setBinding(origin, binding);
        store.tabShown = false;
        store.current = flow;
        boolean launched;
        try { launched = platform.launch(browser, authTab, url, hostOf(origin), RETURN_PATH); }
        catch (RuntimeException failed) { launched = false; }
        if (!launched) { finish(flow, "unavailable", "NO_BROWSER"); return; }
        platform.schedule(expire, TIMEOUT_MS);
    }

    private static String encode(String value) {
        try { return URLEncoder.encode(value, "UTF-8"); }
        catch (java.io.UnsupportedEncodingException never) { throw new IllegalStateException(never); }
    }

    /** The Auth Tab closed: with the return link, cancelled by the person, or because the link did not verify. */
    void onAuthTab(SignInPlatform.Ended how, String uri) {
        Flow flow = store.current;
        if (flow == null || flow.customTab()) return;
        switch (how) {
            case CANCELLED -> finish(flow, "cancelled", null);
            case UNVERIFIED -> finish(flow, "failed", "LINK_UNVERIFIED");
            case FAILED -> finish(flow, "failed", null);
            // The browser verified this redirect and the tab is closed: nothing is left to wait for.
            case RETURNED -> consume(flow, uri, true);
        }
    }

    /**
     * An App Link for the handoff arrived. True when it is the return link for the pending flow's origin, whether or
     * not it is acted on, so the caller does not load it. A link that does not carry this flow's state, or is
     * malformed, is ignored and the flow stays pending: only the state we generated consumes it.
     */
    boolean onReturn(String url) {
        Flow flow = store.current;
        if (flow == null || url == null || !isReturnFor(flow, url)) return false;
        if (!flow.customTab()) { Log.w("PassBook", "native.signin_return_ignored code=AUTH_TAB_PENDING"); return true; }
        consume(flow, url, false);
        return true;
    }

    private static boolean isReturnFor(Flow flow, String url) {
        try {
            return ReaderConfig.originOf(url).equals(flow.origin()) && RETURN_PATH.equals(new URI(url).getPath());
        } catch (URISyntaxException bad) { return false; }
    }

    /** {@code strict}: the tab is already closed, so a bad link ends the flow; otherwise it is dropped and the flow waits. */
    private void consume(Flow flow, String url, boolean strict) {
        String problem = null, code = null, state = null;
        String query = url != null && isReturnFor(flow, url) ? rawQuery(url) : null;
        if (query == null) problem = "RETURN_MISSING";
        else {
            for (String pair : query.split("&")) {
                if (pair.startsWith("code=")) { if (code != null) problem = "DUPLICATE"; code = pair.substring(5); }
                else if (pair.startsWith("state=")) { if (state != null) problem = "DUPLICATE"; state = pair.substring(6); }
            }
            if (problem == null && (code == null || state == null || !CODE.matcher(code).matches() || !STATE.matcher(state).matches())) {
                problem = "MALFORMED";
            }
            if (problem == null && !MessageDigest.isEqual(state.getBytes(StandardCharsets.UTF_8), flow.state().getBytes(StandardCharsets.UTF_8))) {
                problem = "STATE_MISMATCH";
            }
        }
        if (problem != null) {
            Log.w("PassBook", "native.signin_return_ignored code=" + problem);
            if (strict) finish(flow, "failed", "STATE_MISMATCH".equals(problem) ? problem : null);
            return;
        }
        store.current = null;
        platform.cancel(expire);
        platform.cancel(tabGrace);
        if (!platform.exchange(flow.origin(), "code=" + code + "&verifier=" + flow.verifier())) {
            finish(flow, "failed", null);
            return;
        }
        exchanged = flow.origin();
        exchangeLoading = false;
        platform.schedule(clearExchanged, CLEAR_AFTER_MS);
    }

    private static String rawQuery(String url) {
        try { return new URI(url).getRawQuery(); } catch (URISyntaxException bad) { return null; }
    }

    private void clearExchanged() {
        String origin = exchanged;
        exchanged = null;
        exchangeLoading = false;
        platform.cancel(clearExchanged);
        if (origin != null) platform.clearBinding(origin);
    }

    private void tabGrace() {
        Flow flow = store.current;
        if (flow != null && flow.customTab() && store.tabShown) finish(flow, "cancelled", null);
    }

    private void expire() {
        Flow flow = store.current;
        if (flow != null && platform.now() >= flow.deadline()) finish(flow, "failed", null);
    }

    private void finish(Flow flow, String outcome, String code) {
        if (store.current == flow) store.current = null;
        platform.cancel(expire);
        platform.cancel(tabGrace);
        platform.clearBinding(flow.origin());
        end(flow.id(), outcome, code);
    }

    private void end(String id, String outcome, String code) {
        JSONObject event = ctx.message("signInEnded");
        ReaderContext.put(event, "id", id);
        ReaderContext.put(event, "outcome", outcome);
        if (code != null) ReaderContext.put(event, "code", code);
        ctx.send(event);
    }

    /** An in-app path outside /auth, as the contract allows. The server checks it again. */
    static boolean validNext(String next) {
        if (next.isEmpty() || next.length() > 512 || next.charAt(0) != '/' || next.startsWith("//")
            || next.indexOf('\\') >= 0 || next.matches("/auth(/.*|\\?.*)?")) return false;
        for (int index = 0; index < next.length(); index++) if (next.charAt(index) < 0x20 || next.charAt(index) == 0x7f) return false;
        return true;
    }

    private String token(int bytes) { return Base64.getUrlEncoder().withoutPadding().encodeToString(random.apply(bytes)); }

    private static String sha256(String value) {
        try {
            return Base64.getUrlEncoder().withoutPadding()
                .encodeToString(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }

    private static String hostOf(String origin) {
        try { return new URI(origin).getHost(); }
        catch (URISyntaxException bad) { throw new IllegalArgumentException(bad); }
    }
}
