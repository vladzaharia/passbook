package im.plrs.passbook.reader;

import org.json.JSONObject;

/** Window insets in CSS px, as the {@code insets} event carries them. */
record InsetsSnapshot(double top, double right, double bottom, double left, double ime) {
    /** Pixels to CSS px at the device density, to two decimals; a negative inset counts as zero. */
    static InsetsSnapshot of(int top, int right, int bottom, int left, int ime, float density) {
        return new InsetsSnapshot(css(top, density), css(right, density), css(bottom, density), css(left, density), css(ime, density));
    }

    static double css(int px, float density) {
        if (px <= 0 || density <= 0) return 0;
        return Math.round(px / density * 100.0) / 100.0;
    }

    JSONObject event(int version) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "version", version); ReaderContext.put(json, "event", "insets");
        ReaderContext.put(json, "top", top); ReaderContext.put(json, "right", right);
        ReaderContext.put(json, "bottom", bottom); ReaderContext.put(json, "left", left); ReaderContext.put(json, "ime", ime);
        return json;
    }
}
