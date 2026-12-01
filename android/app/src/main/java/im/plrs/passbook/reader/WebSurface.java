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
import org.json.JSONArray;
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
    }
    public final WebView view;
    private final Hooks hooks;
    private final Listener listener;
    private final WebViewAssetLoader assets;
    private ReaderConfig config;
    private JavaScriptReplyProxy reply;
    private boolean ready;
    private int version = 1;
    private Set<String> features = Set.of();

    @SuppressLint("SetJavaScriptEnabled")
    public WebSurface(Activity activity, Listener listener) { this(activity, listener, new Hooks()); }

    @SuppressLint("SetJavaScriptEnabled")
    public WebSurface(Activity activity, Listener listener, Hooks hooks) {
        this.listener = listener;
        this.hooks = hooks;
        view = new WebView(activity);
        view.setDownloadListener(hooks.download);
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
                if (request.isForMainFrame() && NavigationPolicy.decide(request.getUrl().toString(), origin()) != NavigationPolicy.Decision.IN_APP) {
                    Uri url = request.getUrl();
                    view.post(() -> allow(url));
                    return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", java.util.Map.of(),
                        new java.io.ByteArrayInputStream(new byte[0]));
                }
                return assets.shouldInterceptRequest(request.getUrl());
            }
            @Override public void onPageStarted(WebView web, String url, android.graphics.Bitmap icon) {
                invalidate();
                allowAutoplay(url);
                listener.loadStarted();
            }
            @Override public void onPageFinished(WebView web, String url) { listener.loadFinished(); }
            @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request) {
                // Only the configured origin and PassBook hosts load here, and only the configured origin gets
                // the native bridge or camera. A link elsewhere opens in the browser; blocked frames just stop.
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
                Hooks.FileChooser chooser = hooks.fileChooser;
                return chooser != null ? chooser.choose(web, callback, params) : super.onShowFileChooser(web, callback, params);
            }
            @Override public boolean onCreateWindow(WebView web, boolean dialog, boolean userGesture, Message result) {
                Hooks.CreateWindow window = hooks.createWindow;
                return window != null ? window.create(web, dialog, userGesture, result) : super.onCreateWindow(web, dialog, userGesture, result);
            }
            @Override public boolean onJsAlert(WebView web, String url, String message, JsResult result) {
                Hooks.JsDialogs dialogs = hooks.dialogs;
                return dialogs != null ? dialogs.alert(web, url, message, result) : super.onJsAlert(web, url, message, result);
            }
            @Override public boolean onJsConfirm(WebView web, String url, String message, JsResult result) {
                Hooks.JsDialogs dialogs = hooks.dialogs;
                return dialogs != null ? dialogs.confirm(web, url, message, result) : super.onJsConfirm(web, url, message, result);
            }
            @Override public boolean onJsPrompt(WebView web, String url, String message, String defaultValue, JsPromptResult result) {
                Hooks.JsDialogs dialogs = hooks.dialogs;
                return dialogs != null ? dialogs.prompt(web, url, message, defaultValue, result)
                    : super.onJsPrompt(web, url, message, defaultValue, result);
            }
        });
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
                if (!mainFrame || !trusted(origin.toString()) || !trusted(view.getUrl())) return;
                if (message.getType() != WebMessageCompat.TYPE_STRING) return;
                String data = message.getData();
                if (data == null || data.length() > 8192) return;
                try {
                    JSONObject json = new JSONObject(data);
                    boolean hello = json.optString("op").equals("hello");
                    int sent = versionOf(json, hello, version);
                    if (sent != 1 && sent != 2) return;
                    if (hello) {
                        reply = proxy;
                        ready = true;
                        version = negotiate(sent, json.optJSONArray("versions"));
                        features = features(json.optJSONArray("features"));
                    } else if (sent != version && !(sent == 1 && json.optString("op").equals("stop"))) return;
                    if (ready) listener.command(json);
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
        if (!ready || reply == null || !trusted(view.getUrl())) return false;
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            reply.postMessage(message.toString());
            return true;
        }
        return false;
    }

    /** The contract makes {@code version} optional: a message without one speaks the negotiated version (v1 for a hello). */
    static int versionOf(JSONObject json, boolean hello, int negotiated) {
        return json.has("version") ? json.optInt("version") : (hello ? 1 : negotiated);
    }

    /** The highest version both sides speak: 2 only when the web offered it; a v1 hello stays v1. */
    static int negotiate(int sent, JSONArray offered) {
        if (sent != 2 || offered == null) return 1;
        for (int index = 0; index < offered.length(); index++) if (offered.optInt(index) == 2) return 2;
        return 1;
    }

    /** Additive hello features, for example scanAck. Unknown names are kept and ignored; at most sixteen, 32 characters each. */
    static Set<String> features(JSONArray offered) {
        if (offered == null) return Set.of();
        java.util.HashSet<String> names = new java.util.HashSet<>();
        for (int index = 0; index < offered.length() && index < 16; index++) {
            String name = offered.optString(index);
            if (!name.isEmpty() && name.length() <= 32) names.add(name);
        }
        return Set.copyOf(names);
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

    public int version() { return version; }
    public boolean feature(String name) { return features.contains(name); }

    public void invalidate() {
        ready = false;
        version = 1;
        features = Set.of();
        reply = null;
        listener.reset();
    }

    public boolean isReady() { return ready && trusted(view.getUrl()); }
    public boolean trusted(String url) {
        return config != null && url != null && ReaderConfig.originOf(url).equals(config.origin());
    }
    public void destroy() { invalidate(); view.destroy(); }
}
