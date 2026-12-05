package im.plrs.passbook.reader;

import androidx.activity.ComponentActivity;
import androidx.activity.EdgeToEdge;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import im.plrs.passbook.reader.protocol.VasReader;
import org.json.JSONArray;
import org.json.JSONObject;

/** The reader's one screen: a full-bleed WebView, forwarding lifecycle to the {@link BridgeRouter}. */
public final class MainActivity extends ComponentActivity implements WebSurface.Listener, ReaderContext.Ui {
    static final String ACTION_OPEN_SETTINGS = "im.plrs.passbook.reader.OPEN_SETTINGS";
    private ReaderContext ctx;
    private HandlerRegistry handlers;
    private BridgeRouter router;
    private WebSurface web;
    private ShellViews views;
    private boolean loadFailed;
    private boolean scanOn;
    private int rendererLosses;
    private long firstRendererLoss;

    @Override public void onCreate(Bundle state) {
        EdgeToEdge.enable(this);
        super.onCreate(state);
        protectWindow();
        ctx = new ReaderContext(this, new Handler(Looper.getMainLooper()), this);
        ManagedConfig managed = ManagedConfig.read(this);
        ctx.config = startConfig(managed.apply(savedConfig()), getIntent());
        ctx.keepAwake = on -> { scanOn = on; applyAwake(); };
        ctx.awakeChanged = this::applyAwake;
        handlers = new HandlerRegistry(ctx);
        router = new BridgeRouter(handlers.all(), () -> ctx.foreground,
            op -> notice("Verifier requested an unsupported reader operation."));
        ctx.features = router::features;
        ctx.teardown = router::reset;
        ctx.wipeFailed = () -> loadFailed("Could not clear this device. Press Reload.");
        router.gate(handlers.deviceMode::allows);
        ctx.bindActivity(this);
        router.create(this);
        attachWeb();
        views = new ShellViews(this, web.view, this::reload, this::openSettings, handlers.deviceMode::settingsRefused);
        setContentView(views.root);
        handlers.insets.attach(views.root);
        boolean fresh = state == null;
        // A locked profile applies before the page loads and keeps the shell on /scan.
        handlers.deviceMode.coldStart();
        // A wipe owed from before a kill runs first: no page loads until it is verified (review-a10 N1).
        if (handlers.deviceMode.wipePending()) {
            handlers.deviceMode.resumeWipe();
        } else {
            String first = handlers.links.coldStart(getIntent(), managed, fresh);
            web.load(ctx.config, DeviceModeHandler.lockedStart(ctx.webHooks.scanOnly, first, ctx.config.origin()));
            handlers.links.coldReturn(getIntent(), fresh);
        }
        if (ACTION_OPEN_SETTINGS.equals(getIntent().getAction())) views.root.post(this::openSettings);
    }

    /**
     * The whole window shows holder data (names, photos, verdicts), so release builds block screenshots, screen
     * recording and the recents thumbnail. Debug builds stay capturable for screenshots in testing.
     */
    private void protectWindow() {
        SecureWindow.protect(this);
    }

    /** The saved config; an origin that release rules refuse resets to the default verifier. */
    private ReaderConfig savedConfig() {
        ReaderConfig saved = ReaderConfig.load(this);
        ReaderConfig checked = VerifierOriginPolicy.enforce(saved, BuildConfig.DEBUG, ManagedConfig.allowedOrigins(this));
        if (checked != saved) android.util.Log.w("PassBook", "reader.config_reset code=origin_refused");
        return checked;
    }

    /** A debug build can start on one local origin from an intent extra; release builds and bad values keep the saved one. */
    static ReaderConfig startConfig(ReaderConfig saved, Intent intent) {
        String url = NavigationPolicy.debugStartUrl(BuildConfig.DEBUG, intent == null ? null : intent.getStringExtra(NavigationPolicy.START_URL_EXTRA));
        if (url == null) return saved;
        try { return new ReaderConfig(url, saved.passTypeIds(), saved.barcodeAction(), saved.barcodeExtra(), saved.unverifiedScanners()); }
        catch (IllegalArgumentException invalid) { return saved; }
    }

    private void attachWeb() {
        web = new WebSurface(this, this, ctx.webHooks);
        web.view.setBackgroundColor(getColor(R.color.surface));
        ctx.setWeb(web);
    }

    /** The screen stays on while a scan is armed, or by the device profile (always, or while in the foreground). */
    private void applyAwake() {
        boolean on = scanOn || ctx.awake == DeviceModePolicy.Awake.ALWAYS
            || (ctx.awake == DeviceModePolicy.Awake.FOREGROUND && ctx.foreground);
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /** No text-selection menu on a locked device: it offers share, search and web actions. */
    @Override public void onActionModeStarted(android.view.ActionMode mode) {
        super.onActionModeStarted(mode);
        if (ctx != null && ctx.webHooks.scanOnly) mode.finish();
    }

    /** Keystrokes from a keyboard-wedge scanner reach the page only while the WebView holds focus. */
    private void focusWeb() { if (web != null) web.view.requestFocus(); }

    /** The launch state ends with the first load; if that never happens, the Reload overlay takes over. */
    private static final long LAUNCH_TIMEOUT_MS = 20000;
    private final Runnable launchTimeout = () -> { if (views != null && views.launchShown()) loadFailed("Verifier unavailable. Check the connection and reload."); };
    private void showLaunch() { views.showLaunch(); ctx.handler.removeCallbacks(launchTimeout); ctx.handler.postDelayed(launchTimeout, LAUNCH_TIMEOUT_MS); }

    private void reload() {
        if (handlers.deviceMode.retryWipe()) return;
        rendererLosses = 0; loadFailed = false; showLaunch(); web.load(ctx.config, DeviceModeHandler.lockedStart(ctx.webHooks.scanOnly, null, ctx.config.origin())); }

    private void openSettings() {
        if (handlers.deviceMode.settingsRefused()) { Log.w("PassBook", "settings.refused_locked"); return; }
        web.send(ctx.message("cancelled"));
        handlers.scan.settingsOpened();
        SettingsDialog.show(this, ctx.config, next -> {
            if (handlers.deviceMode.settingsRefused()) { Log.w("PassBook", "settings.refused_locked"); return; }
            // A different origin starts clean: its cookies and storage are cleared and the bridge is re-bound to it.
            boolean moved = !next.origin().equals(ctx.config.origin());
            handlers.barcode.unregister(); ctx.config = next; handlers.barcode.register();
            if (moved) web.clearSiteData();
            showLaunch(); loadFailed = false;
            web.load(next);
        }, () -> { handlers.scan.settingsClosed(); focusWeb(); });
    }

    @Override protected void onStart() { super.onStart(); router.start(); }
    @Override protected void onResume() {
        super.onResume(); ctx.foreground = true; web.view.onResume();
        router.resume();
        focusWeb();
    }
    @Override protected void onPause() {
        web.send(ctx.message("cancelled"));
        ctx.foreground = false;
        router.pause();
        web.view.onPause(); super.onPause();
    }
    @Override protected void onStop() { router.stop(); super.onStop(); }
    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); router.saveInstanceState(state); }
    @Override public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus); router.windowFocusChanged(hasFocus);
        if (hasFocus) focusWeb();
    }
    @SuppressLint("RestrictedApi")
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        // A wedge scanner's Tab suffix can move focus off the WebView; take it back before the key is delivered.
        if (web != null && !web.view.hasFocus() && !router.keyEvent(event)) web.view.requestFocus();
        return router.keyEvent(event) || super.dispatchKeyEvent(event);
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent); router.newIntent(intent);
        ReaderConfig next = handlers.deviceMode.settingsRefused() ? ctx.config : startConfig(ctx.config, intent);
        if (!next.equals(ctx.config)) {
            boolean moved = !next.origin().equals(ctx.config.origin());
            handlers.barcode.unregister(); ctx.config = next; handlers.barcode.register();
            if (moved) web.clearSiteData();
            reload();
        }
        if (ACTION_OPEN_SETTINGS.equals(intent.getAction())) openSettings();
    }
    @Override protected void onDestroy() {
        router.destroy(); ctx.handler.removeCallbacksAndMessages(null); web.destroy(); super.onDestroy();
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration next) {
        super.onConfigurationChanged(next);
        router.configurationChanged(next);
    }
    @Override public void onBackPressed() {
        if (router.backPressed()) return;
        if (ctx.webHooks.scanOnly) return;
        if (web.view.canGoBack()) web.view.goBack();
        else super.onBackPressed();
    }
    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        router.permissionsResult(request, permissions, grants);
    }

    @Override public void reset() { if (router != null) router.reset(); }
    @Override public void command(JSONObject json) { router.dispatch(json, ctx); }

    @Override public void loadStarted() { loadFailed = false; if (!handlers.deviceMode.wipePending()) views.hideError(); if (router != null) router.pageStarted(); }
    @Override public void loadFinished() {
        if (!loadFailed) { views.hideLaunch(); ctx.handler.removeCallbacks(launchTimeout); }
        if (router != null) router.pageEnded();
    }
    @Override public void loadFailed(String message) { loadFailed = true; views.showError(message); if (router != null) router.pageEnded(); }

    /** A killed renderer would otherwise take the whole app with it. Rebuild the surface; after three in a minute, wait for Reload. */
    @Override public void rendererGone(boolean crashed) {
        Log.w("PassBook", "scan.webview_renderer_gone crashed=" + crashed);
        router.rendererGone(crashed);
        long now = SystemClock.elapsedRealtime();
        if (rendererLosses == 0 || now - firstRendererLoss > 60000) { rendererLosses = 0; firstRendererLoss = now; }
        rendererLosses++;
        WebSurface old = web;
        attachWeb();
        views.swapWeb(old.view, web.view);
        old.destroy();
        if (ctx.foreground) web.view.onResume();
        focusWeb();
        if (handlers.deviceMode.wipePending()) { loadFailed("Could not clear this device. Press Reload."); return; }
        if (rendererLosses >= 3) { loadFailed("Verifier keeps stopping. Press Reload."); return; }
        showLaunch(); loadFailed = false;
        web.load(ctx.config, DeviceModeHandler.lockedStart(ctx.webHooks.scanOnly, null, ctx.config.origin()));
    }

    @Override public void external(android.net.Uri url) { if (!ctx.scanOnly()) handlers.links.openInBrowser(url.toString()); }

    /** The web login link: native sign-in answers it with the id "shell"; the web OIDC flow never runs here. */
    @Override public void signIn(android.net.Uri url) {
        ctx.handler.post(() -> handlers.signIn.startFromShell(NavigationPolicy.signInRequest(url.toString())));
    }

    /** An issuer page never loads here. The end-session redirect of a logout lands on its post-logout page instead. */
    @Override public void issuer(android.net.Uri url) {
        String target = NavigationPolicy.logoutTarget(url.toString(), ctx.config.origin());
        if (target == null) { notice("Sign-in page blocked."); return; }
        ctx.handler.post(() -> web.view.loadUrl(target));
    }
    @Override public void camera(PermissionRequest request) { handlers.camera.request(request); }
    @Override public void cameraCancelled(PermissionRequest request) { handlers.camera.cancel(request); }

    /** There is no status line any more: notices go to the log only. */
    @Override public void notice(String text) { Log.d("PassBook", "notice " + text); }
    @Override public void noticeColor(int color) { }
    @Override public void scanLabel(String text) { }

    void read(VasReader.Read read) { handlers.nfc.read(read); }

    static void put(JSONObject json, String key, Object value) { ReaderContext.put(json, key, value); }
    static JSONArray features() { return HardwareHandler.featureArray(ScanHandler.FEATURES); }
    static JSONObject capabilitySnapshot(String version, boolean cameraAvailable, String cameraPermission,
                                         boolean nfcSupported, boolean nfcAvailable, boolean nfcReading) {
        return HardwareHandler.capabilitySnapshot(version, cameraAvailable, cameraPermission, nfcSupported, nfcAvailable, nfcReading);
    }
    static JSONObject capabilitySnapshot(String version, boolean cameraAvailable, String cameraPermission,
                                         boolean nfcSupported, boolean nfcAvailable, boolean nfcReading, boolean tags) {
        return HardwareHandler.capabilitySnapshot(version, cameraAvailable, cameraPermission, nfcSupported, nfcAvailable, nfcReading, tags);
    }
}
