package im.plrs.passbook.reader;

import org.json.JSONArray;
import org.json.JSONObject;

/** Posture and hinge in CSS px (design D5), and the {@code displays} event for the main region. No Android types. */
final class LayoutModel {
    private LayoutModel() { }

    /** A folding feature in window pixels. {@code occluding} means the hinge hides content (a gap, as on a Surface Duo). */
    record Fold(boolean halfOpened, boolean separating, boolean occluding, boolean vertical, int left, int top, int right, int bottom) { }

    record Division(double x, double y, double width, double height) { }

    /** {@code posture} is unknown, folded, unfolded or half-folded; {@code division} is null unless the fold separates. */
    record Layout(String posture, Division division) {
        JSONObject json() {
            JSONObject json = new JSONObject();
            ReaderContext.put(json, "posture", posture);
            if (division == null) {
                ReaderContext.put(json, "division", JSONObject.NULL);
            } else {
                JSONObject rect = new JSONObject();
                ReaderContext.put(rect, "x", division.x()); ReaderContext.put(rect, "y", division.y());
                ReaderContext.put(rect, "width", division.width()); ReaderContext.put(rect, "height", division.height());
                ReaderContext.put(json, "division", rect);
            }
            return json;
        }
    }

    static final Layout UNKNOWN = new Layout("unknown", null);

    /**
     * @param fold the first folding feature, or null when the window has none
     * @param coverOnly a foldable with only its cover display in use: posture is folded, whatever the fold says
     */
    static Layout compute(Fold fold, boolean coverOnly, float density) {
        if (coverOnly) return new Layout("folded", null);
        if (fold == null) return new Layout("unfolded", null);
        String posture = fold.halfOpened() ? "half-folded" : "unfolded";
        if (!fold.separating()) return new Layout(posture, null);
        double width = fold.right() - fold.left();
        double height = fold.bottom() - fold.top();
        double x = fold.left();
        double y = fold.top();
        if (!fold.occluding()) {
            // A fold line without a gap: zero across, the full length along.
            if (fold.vertical()) { x = (fold.left() + fold.right()) / 2.0; width = 0; }
            else { y = (fold.top() + fold.bottom()) / 2.0; height = 0; }
        }
        return new Layout(posture, new Division(css(x, density), css(y, density), css(width, density), css(height, density)));
    }

    /**
     * Whether only the cover display is in use, decided by the display, not the window. A closed foldable reports
     * no fold and its whole display is under 600 dp. In multi-window the signal is unclear: the previous value
     * stands. The default is not folded.
     */
    static boolean coverOnly(boolean hingedPhone, boolean foldPresent, boolean multiWindow, double displaySmallestDp, boolean previous) {
        if (!hingedPhone || foldPresent) return false;
        if (multiWindow) return previous;
        return displaySmallestDp < 600;
    }

    /** Pixels to CSS px at the device density, to two decimals; never negative. */
    static double css(double px, float density) {
        if (px <= 0 || density <= 0) return 0;
        return Math.round(px / density * 100.0) / 100.0;
    }

    /** A phone with a cover display is a foldable; a non-foldable is a tablet from 600 dp. */
    static String deviceKind(boolean foldable, double smallestWidthDp) {
        if (foldable) return "foldable";
        return smallestWidthDp >= 600 ? "tablet" : "phone";
    }

    /** The {@code displays} event with the main region only; secondary regions belong to the secondary display handler. */
    static JSONObject displaysEvent(int version, String deviceKind, boolean coverOnly, int widthPx, int heightPx, float density) {
        JSONObject region = new JSONObject();
        ReaderContext.put(region, "id", "main"); ReaderContext.put(region, "kind", coverOnly ? "cover" : "inner");
        ReaderContext.put(region, "width", css(widthPx, density)); ReaderContext.put(region, "height", css(heightPx, density));
        ReaderContext.put(region, "available", true);
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "version", version); ReaderContext.put(json, "event", "displays");
        ReaderContext.put(json, "deviceKind", deviceKind);
        ReaderContext.put(json, "regions", new JSONArray().put(region));
        return json;
    }
}
