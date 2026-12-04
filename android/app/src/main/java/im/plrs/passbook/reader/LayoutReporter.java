package im.plrs.passbook.reader;

import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import androidx.core.content.ContextCompat;
import androidx.core.util.Consumer;
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter;
import androidx.window.layout.DisplayFeature;
import androidx.window.layout.FoldingFeature;
import androidx.window.layout.WindowInfoTracker;
import androidx.window.layout.WindowLayoutInfo;
import androidx.window.layout.WindowMetricsCalculator;
import java.util.List;
import java.util.function.UnaryOperator;
import org.json.JSONObject;

/**
 * Posture and hinge from WindowInfoTracker. The layout rides in {@code capabilities.layout}; a page that lists
 * {@code displays} also gets the {@code displays} event: the main region from here, the secondary regions from the
 * secondary display handler, which also serves {@code assignDisplays}.
 */
final class LayoutReporter implements BridgeHandler {
    private static final String HINGE_SENSOR = "android.hardware.sensor.hinge_angle";
    /** Dual-screen devices (Surface Duo) report a single window as one screen, not a cover display. */
    private static final String DUAL_SCREEN = "com.microsoft.device.display.displaymask";

    private final ReaderContext ctx;
    private final UnaryOperator<JSONObject> secondary;
    private WindowInfoTrackerCallbackAdapter tracker;
    private final Consumer<WindowLayoutInfo> listener = this::onInfo;
    private LayoutModel.Fold fold;
    private boolean known;
    private boolean cover;
    private LayoutModel.Layout layout = LayoutModel.UNKNOWN;
    private String lastDisplays;

    /** @param secondary adds the {@code outer} and {@code external} regions to the {@code displays} event */
    LayoutReporter(ReaderContext ctx, UnaryOperator<JSONObject> secondary) {
        this.ctx = ctx;
        this.secondary = secondary;
        ctx.displaysChanged = this::refresh;
        ctx.layout = () -> (known ? update() : layout).json();
    }

    @Override public List<String> features() { return List.of("displays"); }

    @Override public void onStart() {
        if (tracker != null) return;
        tracker = new WindowInfoTrackerCallbackAdapter(WindowInfoTracker.Companion.getOrCreate(ctx.activity));
        tracker.addWindowLayoutInfoListener(ctx.activity, ContextCompat.getMainExecutor(ctx.activity), listener);
    }

    @Override public void onStop() {
        if (tracker == null) return;
        tracker.removeWindowLayoutInfoListener(listener);
        tracker = null;
    }

    @Override public void onHello() { lastDisplays = null; ctx.handler.post(this::refresh); }

    @Override public void onReset() { lastDisplays = null; }

    @Override public void onConfigurationChanged(Configuration next) { refresh(); }

    private void onInfo(WindowLayoutInfo info) {
        LayoutModel.Fold next = null;
        for (DisplayFeature feature : info.getDisplayFeatures()) {
            if (feature instanceof FoldingFeature) { next = fold((FoldingFeature) feature); break; }
        }
        fold = next;
        known = true;
        ctx.handler.post(this::refresh);
    }

    static LayoutModel.Fold fold(FoldingFeature feature) {
        Rect b = feature.getBounds();
        return new LayoutModel.Fold(feature.getState() == FoldingFeature.State.HALF_OPENED, feature.isSeparating(),
            feature.getOcclusionType() == FoldingFeature.OcclusionType.FULL,
            feature.getOrientation() == FoldingFeature.Orientation.VERTICAL, b.left, b.top, b.right, b.bottom);
    }

    private boolean hingedPhone() {
        PackageManager packages = ctx.activity.getPackageManager();
        return packages.hasSystemFeature(HINGE_SENSOR) && !packages.hasSystemFeature(DUAL_SCREEN);
    }

    private double smallestWidthDp() {
        return ctx.activity.getResources().getConfiguration().smallestScreenWidthDp;
    }

    /** Recomputes from the latest tracker state, so a snapshot built before the next refresh is never stale. */
    private LayoutModel.Layout update() {
        float density = ctx.activity.getResources().getDisplayMetrics().density;
        Rect max = WindowMetricsCalculator.Companion.getOrCreate().computeMaximumWindowMetrics(ctx.activity).getBounds();
        double displayDp = Math.min(max.width(), max.height()) / density;
        cover = LayoutModel.coverOnly(hingedPhone(), fold != null, ctx.activity.isInMultiWindowMode(), displayDp, cover);
        layout = LayoutModel.compute(fold, cover, density);
        return layout;
    }

    /** A change goes out in {@code capabilities}, and the main region in {@code displays}. */
    private void refresh() {
        if (!known) return;
        LayoutModel.Layout before = layout;
        update();
        if (!layout.equals(before)) ctx.report.run();
        float density = ctx.activity.getResources().getDisplayMetrics().density;
        if (!known || !ctx.feature("displays") || !ctx.isReady()) return;
        Rect bounds = WindowMetricsCalculator.Companion.getOrCreate().computeCurrentWindowMetrics(ctx.activity).getBounds();
        String kind = LayoutModel.deviceKind(fold != null || hingedPhone(), smallestWidthDp());
        JSONObject event = regions(LayoutModel.displaysEvent(ctx.version(), kind, cover, bounds.width(), bounds.height(), density));
        String text = event.toString();
        if (!text.equals(lastDisplays) && ctx.send(event)) lastDisplays = text;
    }

    private JSONObject regions(JSONObject event) { return secondary.apply(event); }
}
