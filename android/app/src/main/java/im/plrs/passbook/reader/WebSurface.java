package im.plrs.passbook.reader;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.net.Uri;
import android.os.Message;
import android.webkit.DownloadListener;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.WebMessageCompat;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

public final class WebSurface implements BridgeEmitter {
    public interface Listener {
        void reset();
        void command(JSONObject message);
        void notice(String message);
        void camera(PermissionRequest request);
        /** A link tap to somewhere other than PassBook: hand it to the browser. */
        default void external(Uri url) {}
        /** The page went to the web OIDC start: native sign-in answers it, the WebView never loads it. */
        default void signIn(Uri url) {}
        /** The page went to the identity provider: it never loads here or in the shared browser. */
        default void issuer(Uri url) {}
        /** The WebView's renderer process died. The surface is unusable: build a new one. */
        default void rendererGone(boolean crashed) {}
        default void cameraCancelled(PermissionRequest request) {}
        /** A main-frame navigation began. */
        default void loadStarted() {}
        /** The main frame finished loading (also after a failure: see {@link #loadFailed}). */
        default void loadFinished() {}
        /** The main frame failed or answered with a non-2xx status. */
        default void loadFailed(String message) {}
    }
    /**
     * Extension points a handler can set. They outlive the surface, so a rebuilt WebView keeps them. Unset hooks leave
     * the WebView's default behaviour. {@code download} is read when a surface is built.
     */
    public static final class Hooks {
        public interface FileChooser {
            boolean choose(WebView web, ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params);
        }
        public interface CreateWindow {
            boolean create(WebView web, boolean dialog, boolean userGesture, Message result);
        }
        public interface JsDialogs {
            default boolean alert(WebView web, String url, String message, JsResult result) { return false; }
            default boolean confirm(WebView web, String url, String message, JsResult result) { return false; }
            default boolean prompt(WebView web, String url, String message, String defaultValue, JsPromptResult result) {
                return false;
            }
        }
        public volatile FileChooser fileChooser;
        public volatile DownloadListener download;
        public volatile CreateWindow createWindow;
        public volatile JsDialogs dialogs;
        /** The main-frame URL of each document as it starts loading. */
        public volatile java.util.function.Consumer<String> pageStarted;
        /** A main-frame document finished loading (the blank page of a wipe is waited for). */
        public volatile java.util.function.Consumer<String> pageFinished;
        /** A locked device mode (NX0d): the main frame stays on the app origin's /scan, and nothing leaves the page. */
        public volatile boolean scanOnly;
    }
    public final WebView view;
    private final Hooks hooks;
    private final Listener listener;
    private final WebViewAssetLoader assets;
    private volatile ReaderConfig config;
    private final BridgeSession<JavaScriptReplyProxy> session = new BridgeSession<>();

    @SuppressLint("SetJavaScriptEnabled")
    public WebSurface(Activity activity, Listener listener) { this(activity, listener, new Hooks()); }

    @SuppressLint("SetJavaScriptEnabled")
    public WebSurface(Activity activity, Listener listener, Hooks hooks) {
        this.listener = listener;
        this.hooks = hooks;
        view = new WebView(activity);
        view.setDownloadListener((url, agent, disposition, mime, length) -> {
            DownloadListener download = hooks.download;
            if (download != null && !hooks.scanOnly) download.onDownloadStart(url, agent, disposition, mime, length);
        });
        // No text selection menu or link preview under a locked mode: a long press does nothing.
        view.setOnLongClickListener(v -> hooks.scanOnly);
        view.setContentDescription("PassBook verifier");
        view.setFocusable(true);
        view.setFocusableInTouchMode(true);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        // Popups go to the createWindow hook, which only accepts a user gesture.
        settings.setSupportMultipleWindows(true);
        settings.setUserAgentString(UserAgentMarker.append(settings.getUserAgentString(), BuildConfig.VERSION_NAME));
        assets = new WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(activity)).build();
        view.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView web, WebResourceRequest request) {
                // shouldOverrideUrlLoading does not see form POSTs: a main-frame request that would leave the app
                // is answered "no content" (the page stays) and routed like a link.
                if (hooks.scanOnly && request.isForMainFrame() && !scanAllowed(request)) return blocked();
                if (request.isForMainFrame() && NavigationPolicy.decide(request.getUrl().toString(), origin()) != NavigationPolicy.Decision.IN_APP) {
                    Uri url = request.getUrl();
                    view.post(() -> allow(url));
                    return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", java.util.Map.of(),
                        new java.io.ByteArrayInputStream(new byte[0]));
                }
                return assets.shouldInterceptRequest(request.getUrl());
            }
            @Override public void onPageStarted(WebView web, String url, android.graphics.Bitmap icon) {
                // A hello that beat this callback keeps its session, and the handlers keep what it set up.
                if (!session.pageStarted(trusted(url))) listener.reset();
                java.util.function.Consumer<String> started = hooks.pageStarted;
                if (started != null) started.accept(url);
                allowAutoplay(url);
                listener.loadStarted();
            }
            @Override public void onPageFinished(WebView web, String url) {
                listener.loadFinished();
                java.util.function.Consumer<String> finished = hooks.pageFinished;
                if (finished != null) finished.accept(url);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                // Only the configured origin and PassBook hosts load here, and only the configured origin gets
                // the native bridge or camera. A link elsewhere opens in the browser; blocked frames just stop.
                if (hooks.scanOnly && !scanAllowed(request)) return true;
                if (request.isForMainFrame()) return !allow(request.getUrl());
                return NavigationPolicy.decide(request.getUrl().toString(), origin()) != NavigationPolicy.Decision.IN_APP;
            }
            @Override public boolean onRenderProcessGone(WebView web, android.webkit.RenderProcessGoneDetail detail) {
                listener.rendererGone(detail.didCrash());
                return true;
            }
            @Override public void onReceivedError(WebView web, WebResourceRequest request,
                                                   android.webkit.WebResourceError error) {
                if (request.isForMainFrame()) {
                    invalidate();
                    listener.loadFailed("Verifier unavailable. Check the connection and reload.");
                }
            }
            @Override public void onReceivedHttpError(WebView web, WebResourceRequest request,
                                                      WebResourceResponse response) {
                if (request.isForMainFrame() && InsetsPlan.httpErrorOverlay(response.getStatusCode())) {
                    invalidate();
                    listener.loadFailed("Verifier unavailable. Check the URL and reload.");
                }
            }
        });
        view.setWebChromeClient(new WebChromeClient() {
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (!trusted(request.getOrigin().toString())) { request.deny(); return; }
                listener.camera(request);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) { listener.cameraCancelled(request); }
            @Override public boolean onShowFileChooser(WebView web, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (hooks.scanOnly) { callback.onReceiveValue(null); return true; }
                Hooks.FileChooser chooser = hooks.fileChooser;
                return chooser != null ? chooser.choose(web, callback, params) : super.onShowFileChooser(web, callback, params);
            }
            @Override public boolean onCreateWindow(WebView web, boolean dialog, boolean userGesture, Message result) {
                if (hooks.scanOnly) return false;
                Hooks.CreateWindow window = hooks.createWindow;
                return window != null ? window.create(web, dialog, userGesture, result) : super.onCreateWindow(web, dialog, userGesture, result);
            }
            @Override public boolean onJsAlert(WebView web, String url, String message, JsResult result) {
                if (hooks.scanOnly) { result.cancel(); return true; }
                Hooks.JsDialogs dialogs = hooks.dialogs;
                return dialogs != null ? dialogs.alert(web, url, message, result) : super.onJsAlert(web, url, message, result);
            }
            @Override public boolean onJsConfirm(WebView web, String url, String message, JsResult result) {
                if (hooks.scanOnly) { result.cancel(); return true; }
                Hooks.JsDialogs dialogs = hooks.dialogs;
                return dialogs != null ? dialogs.confirm(web, url, message, result) : super.onJsConfirm(web, url, message, result);
            }
            @Override public boolean onJsPrompt(WebView web, String url, String message, String defaultValue, JsPromptResult result) {
                if (hooks.scanOnly) { result.cancel(); return true; }
                Hooks.JsDialogs dialogs = hooks.dialogs;
                return dialogs != null ? dialogs.prompt(web, url, message, defaultValue, result)
                    : super.onJsPrompt(web, url, message, defaultValue, result);
            }
        });
    }

    /**
     * Under a locked mode: a main-frame navigation must be the app origin's /scan; a subframe navigation must be an
     * app-origin /scan path, data: or blob:. Anything else is dropped, so no link, redirect or iframe leaves the scanner.
     * Subresources (scripts, fetches) are not navigations and stay with the page's own policy.
     */
    private boolean scanAllowed(WebResourceRequest request) {
        String url = request.getUrl().toString();
        if (request.isForMainFrame()) {
            if (!ReaderConfig.originOf(url).equals(origin())) return false;
            return PageGate.isScanPath(request.getUrl().getPath());
        }
        return subframeAllowed(url, origin(), request.getUrl().getPath());
    }

    /** A locked subframe: the app origin's /scan paths, data: or blob: (review-a10 L6). */
    /** An inbound bridge message is at most 17408 UTF-8 bytes (16384 post plus 1024 envelope), as on iOS. */
    static final int INBOUND_MAX_BYTES = 17408;

    static boolean withinInboundCap(String data) {
        if (data == null) return false;
        // Every char is at most 3 UTF-8 bytes, so only a message that could be near the cap needs the exact count.
        if (data.length() > INBOUND_MAX_BYTES) return false;
        if (data.length() * 3 <= INBOUND_MAX_BYTES) return true;
        return data.getBytes(java.nio.charset.StandardCharsets.UTF_8).length <= INBOUND_MAX_BYTES;
    }

    static boolean subframeAllowed(String url, String appOrigin, String path) {
        if (url.startsWith("data:") || url.startsWith("blob:")) return true;
        return ReaderConfig.originOf(url).equals(appOrigin) && PageGate.isScanPath(path);
    }

    private static WebResourceResponse blocked() {
        return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", java.util.Map.of(),
            new java.io.ByteArrayInputStream(new byte[0]));
    }

    /** Autoplay without a tap only for pages the navigation policy keeps in the app, which are the only main-frame pages. */
    private void allowAutoplay(String url) {
        view.getSettings().setMediaPlaybackRequiresUserGesture(NavigationPolicy.decide(url, origin()) != NavigationPolicy.Decision.IN_APP);
    }

    private String origin() { return config == null ? "" : config.origin(); }

    /**
     * Routes a main-frame navigation the page asked for (link, redirect, form or new window). True: load it here.
     * False: the shell took it over (browser, native sign-in, issuer stop) or refused it.
     */
    public boolean allow(Uri url) {
        return switch (NavigationPolicy.decide(url.toString(), origin())) {
            case IN_APP -> true;
            case SIGN_IN -> { listener.signIn(url); yield false; }
            case ISSUER -> { listener.issuer(url); yield false; }
            case EXTERNAL -> { listener.external(url); yield false; }
            case REFUSE -> { listener.notice("Only HTTPS navigation is supported."); yield false; }
        };
    }

    public void load(ReaderConfig next) { load(next, null); }

    /** Loads {@code first} (an App Link on the configured origin) instead of the start URL when given. */
    public void load(ReaderConfig next, String first) {
        invalidate();
        config = next;
        allowAutoplay(next.url());
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
        WebViewCompat.removeWebMessageListener(view, "PassBookNative");
        WebViewCompat.addWebMessageListener(view, "PassBookNative", Set.of(next.origin()),
            (web, message, origin, mainFrame, proxy) -> {
                // The listener is registered for the configured origin only; the frame origin and main-frame flag are
                // the trust check. The visible URL is not: it lags a commit and would drop an early hello.
                if (!mainFrame || !trusted(origin.toString())) return;
                if (message.getType() != WebMessageCompat.TYPE_STRING) return;
                String data = message.getData();
                if (!withinInboundCap(data)) return;
                try {
                    JSONObject json = new JSONObject(data);
                    if (SharedSunProtocol.operation(json.optString("op")) && !data.equals(StrictJson.normalize(data)))
                        return;
                    if (session.accept(json, proxy)) listener.command(json);
                } catch (JSONException exception) {
                    listener.notice("Verifier sent an invalid reader message.");
                }
            });
            // Native loads skip shouldOverrideUrlLoading: only an in-app page may be the first one.
            String target = first != null ? first : next.url();
            if (NavigationPolicy.decide(target, next.origin()) == NavigationPolicy.Decision.IN_APP) view.loadUrl(target);
            else listener.loadFailed("Verifier unavailable. Check the URL and reload.");
        } else listener.loadFailed("Update Android System WebView to connect the reader.");
    }

    public boolean send(JSONObject message) {
        JavaScriptReplyProxy reply = session.replyChannel();
        if (reply == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return false;
        reply.postMessage(message.toString());
        return true;
    }

    /** Forget this device's session with the old origin: cookies, local storage and cache. */
    public void clearSiteData() {
        invalidate();
        android.webkit.CookieManager.getInstance().removeAllCookies(null);
        android.webkit.CookieManager.getInstance().flush();
        android.webkit.WebStorage.getInstance().deleteAllData();
        view.clearCache(true);
        view.clearHistory();
    }

    public int version() { return session.version(); }
    public boolean feature(String name) { return session.feature(name); }

    public void invalidate() {
        session.clear();
        listener.reset();
    }

    public boolean isReady() { return session.isReady(); }
    public boolean trusted(String url) {
        return config != null && url != null && ReaderConfig.originOf(url).equals(config.origin());
    }
    public void destroy() { invalidate(); view.destroy(); }
}
