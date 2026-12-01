package im.plrs.passbook.reader;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Message;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/** {@code target=_blank} and {@code window.open}: PassBook pages load in place, other https goes to the browser. */
final class NavigationHandler implements BridgeHandler {
    private final ReaderContext ctx;

    NavigationHandler(ReaderContext ctx) { this.ctx = ctx; }

    @Override public void onCreate(androidx.activity.ComponentActivity activity) {
        ctx.webHooks.createWindow = (web, dialog, userGesture, result) -> userGesture && popup(result);
    }

    /** Resolves the popup's first URL in a throwaway WebView, routes it, and discards the WebView. */
    private boolean popup(Message result) {
        if (!(result.obj instanceof WebView.WebViewTransport transport)) return false;
        WebView probe = new WebView(ctx.activity);
        probe.getSettings().setJavaScriptEnabled(false);
        probe.getSettings().setAllowFileAccess(false);
        probe.getSettings().setAllowContentAccess(false);
        java.util.concurrent.atomic.AtomicBoolean routed = new java.util.concurrent.atomic.AtomicBoolean();
        Runnable discard = () -> { probe.stopLoading(); probe.destroy(); };
        // The probe only learns the target URL: its own request is answered empty so nothing is fetched here.
        probe.setWebViewClient(new WebViewClient() {
            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame()) route(request.getUrl());
                return new android.webkit.WebResourceResponse("text/plain", "utf-8", new java.io.ByteArrayInputStream(new byte[0]));
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                route(request.getUrl());
                return true;
            }
            private void route(Uri url) {
                if (!routed.compareAndSet(false, true)) return;
                ctx.handler.post(() -> { open(url); discard.run(); });
            }
        });
        // A popup that never navigates must not leak its WebView.
        ctx.handler.postDelayed(() -> { if (routed.compareAndSet(false, true)) discard.run(); }, 10000);
        transport.setWebView(probe);
        result.sendToTarget();
        return true;
    }

    private void open(Uri url) {
        switch (NavigationPolicy.decide(url.toString(), ctx.config.origin())) {
            case IN_APP -> { if (ctx.web != null) ctx.web.view.loadUrl(url.toString()); }
            case EXTERNAL -> {
                try { ctx.activity.startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
                catch (ActivityNotFoundException none) { Log.w("PassBook", "nav.no_browser"); }
            }
            case REFUSE -> Log.w("PassBook", "nav.refused");
        }
    }
}
