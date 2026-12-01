package im.plrs.passbook.reader;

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
 * live only in {@link Store}: process memory, never written anywhere. The code is never logged.
 */
final class SignInHandler implements BridgeHandler {
    static final String FEATURE = "nativeSignIn";
    static final String RETURN_PATH = "/auth/native/return";
    /** The server's flow lifetime; a sign-in that has not come back by then is over. */
    static final long TIMEOUT_MS = 10 * 60 * 1000;
    private static final String START_PATH = "/auth/native/start";
    private static final Pattern CODE = Pattern.compile("[A-Za-z0-9_-]{43}");
    private static final Pattern STATE = Pattern.compile("[A-Za-z0-9_-]{22,64}");

    record Flow(String id, String verifier, String state, String binding, String origin, long deadline) {}

    /** The one pending sign-in. A process-wide instance outlives the activity; process death ends the flow. */
    static final class Store { volatile Flow current; }
    static final Store PROCESS = new Store();

    private final ReaderContext ctx;
    private final SignInPlatform platform;
    private final Store store;
    private final IntFunction<byte[]> random;
    private final Runnable expire = this::expire;

    SignInHandler(ReaderContext ctx) {
        this(ctx, new AndroidSignIn(ctx), PROCESS, size -> {
            byte[] bytes = new byte[size];
            new SecureRandom().nextBytes(bytes);
            return bytes;
        });
    }

    SignInHandler(ReaderContext ctx, SignInPlatform platform, Store store, IntFunction<byte[]> random) {
        this.ctx = ctx; this.platform = platform; this.store = store; this.random = random;
    }

    @Override public Set<String> ops() { return Set.of("signIn"); }
    @Override public List<String> features() { return List.of(FEATURE); }

    @Override public void onCreate(ComponentActivity activity) {
        platform.register(activity, this::onAuthTab);
        Flow pending = store.current;
        if (pending != null) platform.schedule(expire, Math.max(0, pending.deadline() - platform.now()));
    }

    @Override public void onDestroy() { platform.cancel(expire); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        if (!reply.feature(FEATURE)) return;
        String id = message.optString("id");
        if (id.isEmpty() || id.length() > 100) return;
        String next = message.optString("next");
        if (!validNext(next) || store.current != null) { end(id, "failed", null); return; }
        String origin = ctx.config.origin();
        if (ctx.config.isLocal() || origin.isEmpty()) { end(id, "unavailable", null); return; }
        String browser = platform.browser();
        if (browser == null) { end(id, "unavailable", "NO_BROWSER"); return; }
        String verifier = token(32), state = token(18), binding = token(32);
        String url = origin + START_PATH + "?challenge=" + sha256(verifier) + "&state=" + state
            + "&platform=android&bind=" + sha256(binding) + "&next=" + encode(next)
            + (message.optBoolean("stepUp") ? "&step_up=1" : "")
            + ("login".equals(message.optString("prompt")) ? "&prompt=login" : "");
        Flow flow = new Flow(id, verifier, state, binding, origin, platform.now() + TIMEOUT_MS);
        platform.setBinding(origin, binding);
        store.current = flow;
        boolean launched;
        try { launched = platform.launch(browser, platform.authTabSupported(browser), url, hostOf(origin), RETURN_PATH); }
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
        if (flow == null) return;
        switch (how) {
            case CANCELLED -> finish(flow, "cancelled", null);
            case UNVERIFIED -> finish(flow, "failed", "LINK_UNVERIFIED");
            case FAILED -> finish(flow, "failed", null);
            case RETURNED -> { if (!onReturn(uri)) finish(flow, "failed", null); }
        }
    }

    /**
     * The handoff link arrived (Auth Tab result or a verified App Link). False when nothing was waiting for it or it is
     * not the return link: the caller ignores it. Otherwise the link is consumed, once.
     */
    boolean onReturn(String url) {
        Flow flow = store.current;
        if (flow == null || url == null) return false;
        String code = null, state = null;
        try {
            URI uri = new URI(url);
            if (!ReaderConfig.originOf(url).equals(flow.origin()) || !RETURN_PATH.equals(uri.getPath())
                || uri.getRawQuery() == null) return false;
            for (String pair : uri.getRawQuery().split("&")) {
                if (pair.startsWith("code=")) code = pair.substring(5);
                else if (pair.startsWith("state=")) state = pair.substring(6);
            }
        } catch (URISyntaxException bad) { return false; }
        if (code == null || state == null || !CODE.matcher(code).matches() || !STATE.matcher(state).matches()) {
            finish(flow, "failed", null);
            return true;
        }
        if (!MessageDigest.isEqual(state.getBytes(StandardCharsets.UTF_8), flow.state().getBytes(StandardCharsets.UTF_8))) {
            finish(flow, "failed", "STATE_MISMATCH");
            return true;
        }
        store.current = null;
        platform.cancel(expire);
        platform.exchange(flow.origin(), "code=" + code + "&verifier=" + flow.verifier());
        return true;
    }

    private void expire() {
        Flow flow = store.current;
        if (flow != null && platform.now() >= flow.deadline()) finish(flow, "failed", null);
    }

    private void finish(Flow flow, String outcome, String code) {
        if (store.current == flow) store.current = null;
        platform.cancel(expire);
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
