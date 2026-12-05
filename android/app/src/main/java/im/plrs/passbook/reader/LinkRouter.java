package im.plrs.passbook.reader;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;
import androidx.browser.customtabs.CustomTabsClient;
import java.math.BigInteger;
import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;

/**
 * Verified App Links, from a cold start and through {@code onNewIntent}. The manifest claims only
 * {@code https://passbook.mobile} {@code /scan}, {@code /scan/*} and {@code /auth/native/return} (a debug build also its
 * dev origin's return path); anything else that reaches the activity goes to the browser. The sign-in return is handed to {@link SignInHandler}, which ignores it unless it started one.
 */
final class LinkRouter implements BridgeHandler {
    enum Route { SIGN_IN_RETURN, LOAD, BROWSER, IGNORE }

    /** Where a routed link goes. */
    interface Sink {
        void load(String url);
        void browser(String url);
    }

    private static final String PAIR_SEEN = "managedPair";

    private final ReaderContext ctx;
    private final SignInHandler signIn;
    private final Sink sink;

    LinkRouter(ReaderContext ctx, SignInHandler signIn) { this(ctx, signIn, null); }

    LinkRouter(ReaderContext ctx, SignInHandler signIn, Sink sink) {
        this.ctx = ctx; this.signIn = signIn;
        this.sink = sink != null ? sink : new Sink() {
            @Override public void load(String url) { if (ctx.web != null) ctx.web.view.loadUrl(url); }
            @Override public void browser(String url) { LinkRouter.this.openInBrowser(url); }
        };
    }

    /** The routing table. {@code configuredOrigin} is the origin the WebView is on. */
    static Route route(String url, String configuredOrigin) { return route(url, configuredOrigin, BuildConfig.DEV_ORIGIN); }

    /** Only a trusted origin (production, or the debug build's dev origin) is ever routed into the app. */
    static Route route(String url, String configuredOrigin, String devOrigin) {
        if (url == null) return Route.IGNORE;
        String origin = ReaderConfig.originOf(url);
        if (origin.isEmpty()) return Route.IGNORE;
        String path;
        try { path = new URI(url).getPath(); }
        catch (URISyntaxException bad) { return Route.IGNORE; }
        if (path == null || !TrustedOrigin.isTrusted(origin, devOrigin)) return Route.BROWSER;
        if (path.equals(SignInHandler.RETURN_PATH)) return origin.equals(configuredOrigin) ? Route.SIGN_IN_RETURN : Route.IGNORE;
        if (path.equals("/scan") || path.startsWith("/scan/")) return origin.equals(configuredOrigin) ? Route.LOAD : Route.BROWSER;
        return Route.BROWSER;
    }

    /** Review-a10 N1, N2: nothing loads while a wipe is owed, and nothing leaves the app while the device is locked. */
    static Route gate(Route route, boolean wipeOwed, boolean scanOnly) {
        if (route == Route.LOAD && wipeOwed) return Route.IGNORE;
        if (route == Route.BROWSER && scanOnly) return Route.IGNORE;
        return route;
    }

    private Route gated(String link) { return gate(route(link, ctx.config.origin()), ctx.wipeOwed.getAsBoolean(), ctx.scanOnly()); }

    /**
     * What a cold start opens: a link that routes to the scanner, else a managed pairing link not yet used, else null
     * (the saved start URL). A sign-in return never opens anything.
     */
    static String choose(String link, String configuredOrigin, String pairUrl, String seenHash) {
        if (route(link, configuredOrigin) == Route.LOAD) return link;
        if (pairUrl != null && ReaderConfig.originOf(pairUrl).equals(configuredOrigin) && !hash(pairUrl).equals(seenHash)) return pairUrl;
        return null;
    }

    /** The URL to open first, or null for the saved start URL. A link meant for the browser is sent there. */
    String coldStart(Intent intent, ManagedConfig managed, boolean fresh) {
        String link = fresh ? linkOf(intent) : null;
        if (gated(link) == Route.BROWSER) sink.browser(link);
        SharedPreferences prefs = ctx.activity.getSharedPreferences("reader", android.content.Context.MODE_PRIVATE);
        String url = choose(link, ctx.config.origin(), managed.pairUrl(), prefs.getString(PAIR_SEEN, ""));
        if (url != null && url.equals(managed.pairUrl())) prefs.edit().putString(PAIR_SEEN, hash(url)).apply();
        return url;
    }

    /** After the first load started: a sign-in return only counts when this process started the sign-in. */
    void coldReturn(Intent intent, boolean fresh) {
        String link = fresh ? linkOf(intent) : null;
        if (route(link, ctx.config.origin()) == Route.SIGN_IN_RETURN) signIn.onReturn(link);
    }

    @Override public void onNewIntent(Intent intent) { open(linkOf(intent)); }

    void open(String link) {
        switch (gated(link)) {
            case SIGN_IN_RETURN -> signIn.onReturn(link);
            case LOAD -> sink.load(link);
            case BROWSER -> sink.browser(link);
            case IGNORE -> { }
        }
    }

    private static String linkOf(Intent intent) {
        return intent != null && Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getDataString() : null;
    }

    /** The browser the system would not send back here: a Custom Tabs package, named explicitly. */
    void openInBrowser(String url) {
        if (ctx.scanOnly()) { Log.w("PassBook", "link.refused_locked"); return; }
        String browser = CustomTabsClient.getPackageName(ctx.activity, null);
        if (browser == null) { Log.w("PassBook", "link.no_browser"); return; }
        try {
            ctx.activity.startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(browser));
        } catch (ActivityNotFoundException none) { Log.w("PassBook", "link.no_browser"); }
    }

    private static String hash(String value) {
        try { return new BigInteger(1, MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))).toString(16); }
        catch (NoSuchAlgorithmException exception) { throw new IllegalStateException(exception); }
    }
}
