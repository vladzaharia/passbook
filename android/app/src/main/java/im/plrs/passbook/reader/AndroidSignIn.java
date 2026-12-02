package im.plrs.passbook.reader;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.SystemClock;
import android.webkit.CookieManager;
import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.browser.auth.AuthTabIntent;
import androidx.browser.customtabs.CustomTabsClient;
import androidx.browser.customtabs.CustomTabsIntent;
import java.nio.charset.StandardCharsets;

/** The system browser, the WebView's cookie jar and the clock behind {@link SignInHandler}. */
final class AndroidSignIn implements SignInPlatform {
    static final String BINDING_COOKIE = "__Host-wallet_native";
    /** Seconds; the flow itself may take up to ten minutes, so this is as short as the sign-in allows. */
    static final int BINDING_MAX_AGE = 600;
    private final ReaderContext ctx;
    private ActivityResultLauncher<Intent> authTab;

    AndroidSignIn(ReaderContext ctx) { this.ctx = ctx; }

    @Override public void register(ComponentActivity activity, Sink sink) {
        authTab = AuthTabIntent.registerActivityResultLauncher(activity, result -> sink.ended(
            switch (result.resultCode) {
                case AuthTabIntent.RESULT_OK -> Ended.RETURNED;
                case AuthTabIntent.RESULT_CANCELED -> Ended.CANCELLED;
                case AuthTabIntent.RESULT_VERIFICATION_FAILED, AuthTabIntent.RESULT_VERIFICATION_TIMED_OUT -> Ended.UNVERIFIED;
                case AuthTabIntent.RESULT_UNKNOWN_CODE -> Ended.FAILED;
                default -> Ended.FAILED;
            }, result.resultUri == null ? null : result.resultUri.toString()));
    }

    @Override public String browser() { return CustomTabsClient.getPackageName(ctx.activity, null); }

    @Override public boolean authTabSupported(String browser) {
        return authTab != null && CustomTabsClient.isAuthTabSupported(ctx.activity, browser);
    }

    @Override public boolean launch(String browser, boolean useAuthTab, String url, String host, String path) {
        // Ephemeral browsing keeps the tab out of the cookie jar the browser shares with other apps, where it is offered.
        boolean ephemeral = CustomTabsClient.isEphemeralBrowsingSupported(ctx.activity, browser);
        try {
            if (useAuthTab) {
                AuthTabIntent tab = new AuthTabIntent.Builder().setEphemeralBrowsingEnabled(ephemeral).build();
                tab.intent.setPackage(browser);
                tab.launch(authTab, Uri.parse(url), host, path);
            } else {
                CustomTabsIntent tab = new CustomTabsIntent.Builder().setEphemeralBrowsingEnabled(ephemeral).build();
                tab.intent.setPackage(browser);
                tab.launchUrl(ctx.activity, Uri.parse(url));
            }
            return true;
        } catch (ActivityNotFoundException none) { return false; }
    }

    /** Not flushed: the jar writes it to disk on its own schedule at most, and Max-Age bounds how long it can live there. */
    @Override public void setBinding(String origin, String value) {
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setCookie(origin, bindingCookie(value));
    }

    static String bindingCookie(String value) {
        return BINDING_COOKIE + "=" + value + "; Secure; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + BINDING_MAX_AGE;
    }

    @Override public void clearBinding(String origin) {
        CookieManager cookies = CookieManager.getInstance();
        cookies.setCookie(origin, BINDING_COOKIE + "=; Secure; Path=/; Max-Age=0");
        cookies.flush();
    }

    @Override public boolean exchange(String origin, String form) {
        if (ctx.web == null) return false;
        ctx.web.view.postUrl(origin + "/auth/native/exchange", form.getBytes(StandardCharsets.UTF_8));
        return true;
    }

    @Override public void schedule(Runnable task, long delayMs) { ctx.handler.postDelayed(task, delayMs); }
    @Override public void cancel(Runnable task) { ctx.handler.removeCallbacks(task); }
    @Override public long now() { return SystemClock.elapsedRealtime(); }
}
