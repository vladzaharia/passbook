package im.plrs.passbook.reader;

import androidx.activity.ComponentActivity;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.PermissionRequest;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import im.plrs.passbook.reader.protocol.VasReader;
import org.json.JSONArray;
import org.json.JSONObject;

/** The reader's one screen: builds the views, forwards lifecycle to the {@link BridgeRouter}, owns the WebView surface. */
public final class MainActivity extends ComponentActivity implements WebSurface.Listener, ReaderContext.Ui {
    private ReaderContext ctx;
    private HandlerRegistry handlers;
    private BridgeRouter router;
    private WebSurface web;
    private LinearLayout root;
    private int rendererLosses;
    private long firstRendererLoss;
    private TextView status;
    private TextView title;
    private Button scan;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        ctx = new ReaderContext(this, new Handler(Looper.getMainLooper()), this);
        ctx.config = ReaderConfig.load(this);
        handlers = new HandlerRegistry(ctx);
        router = new BridgeRouter(handlers.all(), () -> ctx.foreground,
            op -> notice("Verifier requested an unsupported reader operation."));
        ctx.features = router::features;
        ctx.bindActivity(this);
        router.create(this);
        buildUi();
        web.load(ctx.config);
    }

    private void buildUi() {
        root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xfff5f4ef);
        int padding = dp(12);
        root.setPadding(padding, 0, padding, 0);
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars()
                | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(padding + bars.left, bars.top, padding + bars.right, bars.bottom);
            // Consume what the root padded, so the WebView adds no safe-area inset of its own on top.
            return new WindowInsetsCompat.Builder(windowInsets).setInsets(WindowInsetsCompat.Type.systemBars(), Insets.NONE)
                .setInsets(WindowInsetsCompat.Type.displayCutout(), Insets.NONE)
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build();
        });
        LinearLayout header = new LinearLayout(this);
        header.setGravity(android.view.Gravity.CENTER_VERTICAL);
        title = new TextView(this);
        title.setText(R.string.app_name); title.setTextSize(20); title.setTextColor(0xff182136);
        header.addView(title, new LinearLayout.LayoutParams(0, dp(56), 1));
        Button settings = new Button(this);
        settings.setText(R.string.settings); settings.setMinHeight(dp(48));
        settings.setContentDescription("Settings. Press and hold to open.");
        // Press and hold: a held-out device cannot repoint the verifier by accident or by a passer-by.
        settings.setOnClickListener(view -> notice("Press and hold Settings to change them."));
        settings.setOnLongClickListener(view -> { openSettings(); return true; });
        header.addView(settings);
        root.addView(header);
        status = new TextView(this);
        status.setTextSize(16); status.setMinHeight(dp(48)); status.setTextColor(0xff34415d);
        status.setGravity(android.view.Gravity.CENTER_VERTICAL);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        root.addView(status);
        LinearLayout actions = new LinearLayout(this);
        scan = new Button(this);
        scan.setText(R.string.pause_nfc);
        scan.setOnClickListener(view -> handlers.scan.toggleArmed());
        actions.addView(scan, new LinearLayout.LayoutParams(0, dp(48), 1));
        Button reload = new Button(this);
        reload.setText(R.string.reload); reload.setOnClickListener(view -> { rendererLosses = 0; web.load(ctx.config); });
        actions.addView(reload, new LinearLayout.LayoutParams(0, dp(48), 1));
        root.addView(actions);
        EditText barcode = new EditText(this);
        barcode.setHint("Scan barcode here"); barcode.setContentDescription("Hardware barcode input");
        barcode.setSingleLine(true); barcode.setShowSoftInputOnFocus(false);
        barcode.setImeOptions(EditorInfo.IME_ACTION_GO);
        barcode.setOnKeyListener((view, keyCode, event) -> {
            if (keyCode != KeyEvent.KEYCODE_ENTER && keyCode != KeyEvent.KEYCODE_NUMPAD_ENTER) return false;
            if (event.getAction() == KeyEvent.ACTION_UP) {
                barcode(barcode.getText().toString()); barcode.setText("");
            }
            return true;
        });
        barcode.setOnEditorActionListener((input, action, event) -> {
            if (action == EditorInfo.IME_ACTION_GO || action == EditorInfo.IME_ACTION_DONE) {
                barcode(input.getText().toString()); input.setText("");
                return true;
            }
            return false;
        });
        root.addView(barcode, new LinearLayout.LayoutParams(-1, dp(56)));
        attachWeb();
        root.addView(web.view, new LinearLayout.LayoutParams(-1, 0, 1));
        setContentView(root);
        notice("Connecting reader…");
    }

    private void attachWeb() { web = new WebSurface(this, this, ctx.webHooks); ctx.setWeb(web); }

    private void openSettings() {
        web.send(ctx.message("cancelled"));
        handlers.scan.settingsOpened();
        SettingsDialog.show(this, ctx.config, next -> {
            // A different origin starts clean: its cookies and storage are cleared and the bridge is re-bound to it.
            boolean moved = !next.origin().equals(ctx.config.origin());
            handlers.barcode.unregister(); ctx.config = next; handlers.barcode.register();
            if (moved) web.clearSiteData();
            web.load(next);
        }, handlers.scan::settingsClosed);
    }

    @Override protected void onStart() { super.onStart(); router.start(); }
    @Override protected void onResume() {
        super.onResume(); ctx.foreground = true; web.view.onResume();
        router.resume();
    }
    @Override protected void onPause() {
        web.send(ctx.message("cancelled"));
        ctx.foreground = false;
        router.pause();
        web.view.onPause(); super.onPause();
    }
    @Override protected void onStop() { router.stop(); super.onStop(); }
    @Override protected void onSaveInstanceState(Bundle state) { super.onSaveInstanceState(state); router.saveInstanceState(state); }
    @Override public void onWindowFocusChanged(boolean hasFocus) { super.onWindowFocusChanged(hasFocus); router.windowFocusChanged(hasFocus); }
    @SuppressLint("RestrictedApi")
    @Override public boolean dispatchKeyEvent(KeyEvent event) { return router.keyEvent(event) || super.dispatchKeyEvent(event); }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); router.newIntent(intent); }
    @Override protected void onDestroy() {
        router.destroy(); ctx.handler.removeCallbacksAndMessages(null); web.destroy(); super.onDestroy();
    }
    @Override public void onConfigurationChanged(android.content.res.Configuration next) {
        super.onConfigurationChanged(next);
        // fontScale is handled here, so sp sizes are re-applied against the new metrics.
        if (title != null) title.setTextSize(20);
        if (status != null) status.setTextSize(16);
        router.configurationChanged(next);
    }
    @Override public void onBackPressed() {
        if (router.backPressed()) return;
        if (web.view.canGoBack()) web.view.goBack();
        else super.onBackPressed();
    }
    @Override public void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(request, permissions, grants);
        router.permissionsResult(request, permissions, grants);
    }

    @Override public void reset() { if (router != null) router.reset(); }
    @Override public void command(JSONObject json) { router.dispatch(json, ctx); }

    /** A killed renderer would otherwise take the whole app with it. Rebuild the surface; after three in a minute, wait for Reload. */
    @Override public void rendererGone(boolean crashed) {
        Log.w("PassBook", "scan.webview_renderer_gone crashed=" + crashed);
        router.rendererGone(crashed);
        long now = SystemClock.elapsedRealtime();
        if (rendererLosses == 0 || now - firstRendererLoss > 60000) { rendererLosses = 0; firstRendererLoss = now; }
        rendererLosses++;
        int index = root.indexOfChild(web.view);
        root.removeView(web.view);
        web.destroy();
        attachWeb();
        root.addView(web.view, Math.max(index, 0), new LinearLayout.LayoutParams(-1, 0, 1));
        if (ctx.foreground) web.view.onResume();
        if (rendererLosses >= 3) { notice("Verifier keeps stopping. Press Reload."); return; }
        web.load(ctx.config);
        notice("Verifier restarted");
    }

    @Override public void external(android.net.Uri url) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
        catch (android.content.ActivityNotFoundException none) { notice("No browser to open that link."); }
    }
    @Override public void camera(PermissionRequest request) { handlers.camera.request(request); }
    @Override public void cameraCancelled(PermissionRequest request) { handlers.camera.cancel(request); }

    @Override public void notice(String text) { status.setTextColor(0xff34415d); status.setText(text); }
    @Override public void noticeColor(int color) { status.setTextColor(color); }
    @Override public void scanLabel(String text) { scan.setText(text); }

    void barcode(String value) { handlers.barcode.barcode(value); }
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
    private int dp(int value) { return (int) (value * getResources().getDisplayMetrics().density); }
}
