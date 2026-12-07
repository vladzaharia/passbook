package im.plrs.passbook.reader;

import android.annotation.SuppressLint;
import android.app.Presentation;
import android.content.Context;
import android.hardware.display.DisplayManager;
import android.os.Binder;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Display;
import android.view.WindowManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.content.ContextCompat;
import androidx.core.util.Consumer;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.window.area.WindowAreaCapability;
import androidx.window.area.WindowAreaController;
import androidx.window.area.WindowAreaInfo;
import androidx.window.area.WindowAreaPresentationSessionCallback;
import androidx.window.area.WindowAreaSessionPresenter;
import androidx.window.java.area.WindowAreaControllerCallbackAdapter;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.json.JSONObject;

/**
 * Secondary displays (design section 9): the {@code outer} (rear display) and {@code external} (Presentation) regions
 * of the {@code displays} event, {@code assignDisplays}, {@code displayPost}, and the legacy customer ops. A region
 * with a role hosts a second WebView on {@code /scan?display-role=customer&region=<id>} that has the
 * {@code PassBookCustomerDisplay} object and no {@code PassBookNative}. The main WebView and the scan session are
 * never touched. What may happen is decided in {@link DisplayModel}; this class only talks to the OS.
 */
@androidx.annotation.OptIn(markerClass = androidx.window.core.ExperimentalWindowApi.class)
final class SecondaryDisplayHandler implements BridgeHandler {
    private static final String TAG = "PassBook";
    private static final long CHANGE_DEBOUNCE_MS = 250;
    private static final Set<String> STATUSES = Set.of("ready", "checking", "accepted", "checkedOut", "rejected", "failed");
    private static final String OBJECT_SCRIPT =
        "window.PassBookCustomerDisplay=window.PassBookCustomerDisplay||{status:'ready',branding:null,onmessage:null};";

    /** One open secondary surface. */
    private static final class Slot {
        WebView web;
        Presentation presentation;
        WindowAreaSessionPresenter session;
        /** The level the page on screen said in its hello; forgotten on every navigation. */
        final CustomerDisplayBridge.HelloState hello = new CustomerDisplayBridge.HelloState();
    }

    private final ReaderContext ctx;
    private final DisplayModel model = new DisplayModel();
    private final Map<String, Slot> slots = new HashMap<>();
    private DisplayManager displays;
    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int displayId) { rescan(); }
        @Override public void onDisplayRemoved(int displayId) { rescan(); }
        @Override public void onDisplayChanged(int displayId) {
            // Refresh rate and brightness changes arrive in bursts: one rescan after they settle.
            ctx.handler.removeCallbacks(rescanLater);
            ctx.handler.postDelayed(rescanLater, CHANGE_DEBOUNCE_MS);
        }
    };
    private final Runnable rescanLater = this::rescan;
    private WindowAreaControllerCallbackAdapter area;
    private final Consumer<List<WindowAreaInfo>> areaListener = this::onAreas;
    private Binder rearToken;
    private int externalId = -1;
    private int rearDisplayId = -1;
    private String status = "ready";
    private String branding;
    private int statusGeneration;

    SecondaryDisplayHandler(ReaderContext ctx) {
        this.ctx = ctx;
        ctx.customerDisplay = model::capability;
        ctx.displayHardware = model::hardware;
    }

    @Override public Set<String> ops() { return Set.of("assignDisplays", "displayPost", "customerStatus", "customerBranding"); }

    /** Kiosk, Customer screen and Monitor keep every secondary off (D-K3). Not wired until the device-mode package. */
    void setSecondariesOff(boolean off) {
        model.setSecondariesOff(off);
        apply(model.reconcile());
        changed();
    }

    /** The {@code outer} and {@code external} regions, appended to the {@code displays} event. */
    JSONObject addRegions(JSONObject event) { return model.addRegions(event); }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        switch (message.optString("op")) {
            case "assignDisplays" -> {
                if (!DisplayModel.validId(message.optString("id"))) return;
                DisplayModel.Result result = model.assign(message.opt("assign"));
                if (result.ok()) apply(model.reconcile());
                JSONObject json = ctx.message("displaysResult");
                ReaderContext.put(json, "id", message.optString("id")); ReaderContext.put(json, "ok", result.ok());
                if (result.code() != null) ReaderContext.put(json, "code", result.code());
                reply.send(json);
                if (result.ok()) ctx.report.run();
            }
            case "displayPost" -> {
                String region = message.optString("region");
                String text = model.route(region, message.opt("message"));
                Slot slot = slots.get(region);
                if (text != null && slot != null) post(slot, text);
            }
            case "customerStatus" -> {
                String next = message.optString("status");
                if (!ctx.isReady() || !ctx.foreground || !STATUSES.contains(next)) return;
                setStatus(next);
            }
            case "customerBranding" -> {
                JSONObject relay = DisplayModel.branding(message);
                if (!ctx.isReady() || relay == null) return;
                branding = relay.optJSONObject("branding").toString();
                for (String region : model.loadedRegions()) {
                    run(slots.get(region), "d.branding=" + branding + ";" + deliver(relay.toString()));
                }
            }
            default -> { }
        }
    }

    @Override public void onStart() {
        displays = ctx.activity.getSystemService(DisplayManager.class);
        if (displays != null) displays.registerDisplayListener(displayListener, ctx.handler);
        if (android.os.Build.VERSION.SDK_INT >= 34 && area == null) {
            area = new WindowAreaControllerCallbackAdapter(WindowAreaController.getOrCreate());
            area.addWindowAreaInfoListListener(ContextCompat.getMainExecutor(ctx.activity), areaListener);
        }
        rescan(true);
    }

    @Override public void onStop() {
        ctx.handler.removeCallbacks(rescanLater);
        if (displays != null) displays.unregisterDisplayListener(displayListener);
        if (area != null) { area.removeWindowAreaInfoListListener(areaListener); area = null; }
        // Nothing may draw on a display the listeners no longer watch: close now, reopen from what is wanted in onStart.
        rearToken = null;
        model.setRear(DisplayModel.Rear.NONE, null);
        apply(model.suspend());
    }

    /** A new page session, or a reload: every secondary closes and the page assigns again after its next {@code displays}. */
    @Override public void onReset() {
        apply(model.reset());
        statusGeneration++;
        status = "ready";
        branding = null;
    }

    @Override public void onDestroy() {
        for (String region : new ArrayList<>(slots.keySet())) teardown(region);
    }

    private void changed() {
        ctx.displaysChanged.run();
        ctx.report.run();
    }

    private void rescan() { rescan(false); }

    /** Reports only when the model's view changed, or when {@code force}. */
    private void rescan(boolean force) {
        if (model.rearPending()) return;
        String before = model.signature();
        DisplayModel.DisplayInfo pick = null;
        if (displays != null) {
            List<DisplayModel.DisplayInfo> found = new ArrayList<>();
            for (Display display : displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)) {
                DisplayMetrics metrics = new DisplayMetrics();
                display.getRealMetrics(metrics);
                found.add(new DisplayModel.DisplayInfo(display.getDisplayId(), metrics.widthPixels, metrics.heightPixels, metrics.density, true));
            }
            pick = DisplayModel.pickExternal(found, rearDisplayId);
        }
        if (pick == null || pick.id() != externalId) {
            // Another display is another surface: the old role does not carry over.
            model.setExternal(null);
            apply(model.reconcile());
        }
        externalId = pick == null ? -1 : pick.id();
        model.setExternal(pick == null ? null : DisplayModel.surface(pick.widthPx(), pick.heightPx(), pick.density()));
        apply(model.reconcile());
        if (force || !before.equals(model.signature())) changed();
    }

    private void onAreas(List<WindowAreaInfo> infos) {
        DisplayModel.Rear rear = DisplayModel.Rear.NONE;
        DisplayModel.Surface size = null;
        Binder token = null;
        float density = ctx.activity.getResources().getDisplayMetrics().density;
        for (WindowAreaInfo info : infos) {
            if (!info.getType().equals(WindowAreaInfo.Type.TYPE_REAR_FACING)) continue;
            WindowAreaCapability capability = info.getCapability(WindowAreaCapability.Operation.OPERATION_PRESENT_ON_AREA);
            if (capability == null) continue;
            WindowAreaCapability.Status state = capability.getStatus();
            if (state.equals(WindowAreaCapability.Status.WINDOW_AREA_STATUS_UNSUPPORTED)) continue;
            rear = state.equals(WindowAreaCapability.Status.WINDOW_AREA_STATUS_AVAILABLE)
                || state.equals(WindowAreaCapability.Status.WINDOW_AREA_STATUS_ACTIVE)
                ? DisplayModel.Rear.AVAILABLE : DisplayModel.Rear.UNAVAILABLE;
            size = DisplayModel.surface(info.getMetrics().getBounds().width(), info.getMetrics().getBounds().height(), density);
            token = info.getToken();
            break;
        }
        rearToken = token;
        String before = model.signature();
        model.setRear(rear, size);
        apply(model.reconcile());
        if (!before.equals(model.signature())) changed();
    }

    private void apply(List<DisplayModel.Action> actions) {
        for (DisplayModel.Action action : actions) {
            if (!action.open()) { teardown(action.region()); continue; }
            if (!open(action.region())) { model.gone(action.region()); teardown(action.region()); }
        }
    }

    private boolean open(String region) {
        String origin = ctx.config.origin();
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return false;
        Slot slot = new Slot();
        slots.put(region, slot);
        String url = DisplayModel.url(origin, region);
        if (region.equals(DisplayModel.EXTERNAL)) {
            Display display = displays == null ? null : displays.getDisplay(externalId);
            if (display == null) return false;
            try {
                slot.presentation = new Presentation(ctx.activity, display);
                slot.web = webView(region, slot.presentation.getContext(), origin);
                slot.presentation.setContentView(slot.web);
                slot.presentation.setOnDismissListener(dialog -> {
                    if (slots.get(region) != slot) return;
                    model.gone(region);
                    teardown(region);
                    changed();
                });
                slot.presentation.show();
            } catch (WindowManager.InvalidDisplayException | WindowManager.BadTokenException exception) {
                Log.w(TAG, "scan.display_open_failed region=" + region);
                return false;
            }
            slot.web.loadUrl(url);
            return true;
        }
        if (rearToken == null || area == null) return false;
        model.setRearPending(true);
        area.presentContentOnWindowArea(rearToken, ctx.activity, ContextCompat.getMainExecutor(ctx.activity),
            new WindowAreaPresentationSessionCallback() {
                @Override public void onSessionStarted(WindowAreaSessionPresenter session) {
                    if (slots.get(region) != slot) { model.setRearPending(false); session.close(); return; }
                    slot.session = session;
                    rearDisplayId = displayId(session.getContext());
                    model.setRearPending(false);
                    slot.web = webView(region, session.getContext(), origin);
                    session.setContentView(slot.web);
                    slot.web.loadUrl(url);
                    rescan();
                }
                @Override public void onSessionEnded(Throwable error) {
                    rearDisplayId = -1;
                    model.setRearPending(false);
                    if (slots.get(region) == slot) { model.gone(region); teardown(region); }
                    rescan(true);
                }
                @Override public void onContainerVisibilityChanged(boolean visible) { }
            });
        return true;
    }

    private static int displayId(Context context) {
        Display display = android.os.Build.VERSION.SDK_INT >= 30 ? context.getDisplay() : null;
        return display == null ? -1 : display.getDisplayId();
    }

    /** Removes the surface for {@code region}; safe when none is open. */
    private void teardown(String region) {
        Slot slot = slots.remove(region);
        if (region.equals(DisplayModel.OUTER)) model.setRearPending(false);
        if (slot == null) return;
        if (slot.presentation != null) { slot.presentation.setOnDismissListener(null); slot.presentation.dismiss(); }
        if (slot.session != null) slot.session.close();
        if (slot.web != null) { slot.web.stopLoading(); slot.web.destroy(); }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private WebView webView(String region, Context context, String origin) {
        WebView web = new WebView(context);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setUserAgentString(UserAgentMarker.append(settings.getUserAgentString(), BuildConfig.VERSION_NAME));
        web.setBackgroundColor(0xFF000000);
        // No PassBookNative here: the page gets the customer object and nothing that reaches the scanner.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, OBJECT_SCRIPT, Set.of(origin));
        }
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !origin.equals(ReaderConfig.originOf(request.getUrl().toString()));
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (DisplayModel.blocked(origin, ReaderConfig.originOf(request.getUrl().toString()), request.isForMainFrame(), request.getRequestHeaders())) {
                    return new WebResourceResponse("text/plain", "utf-8", 204, "No Content", Map.of(),
                        new java.io.ByteArrayInputStream(new byte[0]));
                }
                return null;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                model.loaded(region, false);
                Slot slot = slots.get(region);
                if (slot != null) slot.hello.started();
            }
            @Override public void onPageCommitVisible(WebView view, String url) {
                Slot slot = slots.get(region);
                if (slot != null) slot.hello.didCommit();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!origin.equals(ReaderConfig.originOf(url == null ? "" : url)) || !model.loaded(region, true)) return;
                Slot slot = slots.get(region);
                if (slot != null) run(slot, "d.status=" + JSONObject.quote(status) + ";d.branding=" + (branding == null ? "null" : branding) + ";");
            }
            @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                Log.w(TAG, "scan.display_renderer_gone region=" + region);
                model.gone(region);
                ctx.handler.post(() -> { teardown(region); changed(); });
                return true;
            }
        });
        return web;
    }

    private static String deliver(String relayJson) {
        return "if(typeof d.onmessage==='function')d.onmessage({data:" + JSONObject.quote(relayJson) + "});";
    }

    /** Runs a script with {@code d} bound to the page's customer object, only while the page is on the trusted origin. */
    private void run(Slot slot, String body) {
        if (slot == null || slot.web == null) return;
        String origin = ctx.config.origin();
        String url = slot.web.getUrl();
        if (url == null || !origin.equals(ReaderConfig.originOf(url))) return;
        slot.web.evaluateJavascript("(function(){var d=window.PassBookCustomerDisplay;if(!d)return;" + body + "})();", null);
    }

    /**
     * Reads the page's hello ({@code d.hello}), then hands it the message shaped to its level. A read that began on a document
     * since replaced is dropped: a hello from the old page must not set the level of the new one.
     */
    private void post(Slot slot, String text) {
        if (slot.web == null) return;
        String origin = ctx.config.origin();
        String url = slot.web.getUrl();
        if (url == null || !origin.equals(ReaderConfig.originOf(url))) return;
        int generation = slot.hello.generation();
        slot.web.evaluateJavascript("(function(){var d=window.PassBookCustomerDisplay;return d&&d.hello?JSON.stringify(d.hello):null;})();", value -> {
            if (generation != slot.hello.generation() || !slot.hello.committed()) return;
            // evaluateJavascript hands back a JSON value: here a string holding the hello's JSON, or null.
            String json = null;
            try {
                if (value != null && value.startsWith("\"")) json = (String) new org.json.JSONTokener(value).nextValue();
            } catch (org.json.JSONException ignored) { /* an unreadable hello is no hello */ }
            slot.hello.hello(json);
            String shaped = CustomerDisplayBridge.message(text, slot.hello.level());
            if (shaped != null) run(slot, "if(typeof d.onmessage==='function')d.onmessage({data:" + JSONObject.quote(shaped) + "});");
        });
    }

    private void setStatus(String next) {
        status = next;
        int generation = ++statusGeneration;
        JSONObject relay = new JSONObject();
        ReaderContext.put(relay, "op", "customerStatus"); ReaderContext.put(relay, "status", next);
        for (String region : model.loadedRegions()) {
            run(slots.get(region), "d.status=" + JSONObject.quote(next) + ";" + deliver(relay.toString()));
        }
        long ttl = switch (next) { case "accepted", "checkedOut" -> 4000; case "rejected", "failed" -> 6000; default -> 0; };
        if (ttl > 0) ctx.handler.postDelayed(() -> { if (generation == statusGeneration) setStatus("ready"); }, ttl);
    }
}
