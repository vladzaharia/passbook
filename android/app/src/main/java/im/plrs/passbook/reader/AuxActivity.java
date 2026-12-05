package im.plrs.passbook.reader;

import android.util.Log;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

/**
 * Second window for the admin pages and the Customer screen. It has no bridge: no native sign-in, hardware or shell ops
 * (those stay with the first window). It shares the WebView cookie store, so the session carries over. It loads only a
 * trusted-origin /admin or /scan URL; same-origin navigation stays, anything else opens in the browser.
 * Downloads, file choosers, JS dialogs and print are refused with a toast: they belong to the main window.
 */
@SuppressLint("SetJavaScriptEnabled")
public final class AuxActivity extends Activity {
    static final int MAX_OPEN = 3;
    private static final java.util.concurrent.atomic.AtomicInteger OPEN = new java.util.concurrent.atomic.AtomicInteger();
    private WebView web;
    private boolean counted;

    /** Second windows alive now; a page cannot open more than {@link #MAX_OPEN}. */
    static int open() { return OPEN.get(); }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        SecureWindow.protect(this);
        String url = getIntent().getStringExtra(ShellHandler.EXTRA_URL);
        if (!ShellPolicy.validWindowUrl(url, BuildConfig.DEV_ORIGIN)) { finish(); return; }
        String origin = ReaderConfig.originOf(url);
        counted = true;
        OPEN.incrementAndGet();
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUserAgentString(UserAgentMarker.append(settings.getUserAgentString(), BuildConfig.VERSION_NAME));
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (!request.isForMainFrame() || origin.equals(ReaderConfig.originOf(target.toString()))) return false;
                String scheme = target.getScheme();
                if ("https".equals(scheme)) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, target).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (RuntimeException failure) { Log.w("PassBook", "aux.no_browser"); }
                }
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                callback.onReceiveValue(null);
                refuse();
                return true;
            }
            @Override public boolean onJsAlert(WebView view, String u, String message, android.webkit.JsResult result) {
                result.cancel(); refuse(); return true;
            }
            @Override public boolean onJsConfirm(WebView view, String u, String message, android.webkit.JsResult result) {
                result.cancel(); refuse(); return true;
            }
            @Override public boolean onJsPrompt(WebView view, String u, String message, String def, android.webkit.JsPromptResult result) {
                result.cancel(); refuse(); return true;
            }
        });
        web.setDownloadListener((u, ua, cd, mime, len) -> refuse());
        FrameLayout root = new FrameLayout(this);
        root.addView(web);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        setContentView(root);
        web.loadUrl(url);
    }

    private void refuse() { Toast.makeText(this, "Open in the main window", Toast.LENGTH_SHORT).show(); }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else finish();
    }

    @Override protected void onDestroy() {
        if (counted) { counted = false; OPEN.decrementAndGet(); }
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
