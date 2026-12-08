package im.plrs.passbook.reader;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Secondary displays (design section 9) without Android types: which regions exist, which role each is assigned,
 * what to open or close, and where a {@code displayPost} may go. The glue in {@link SecondaryDisplayHandler} feeds it
 * what the OS reports and carries out the {@link Action}s it returns.
 */
final class DisplayModel {
    static final int POST_MAX_BYTES = 16384;
    static final String OUTER = "outer";
    static final String EXTERNAL = "external";
    static final String CUSTOMER = "customer";
    private static final String[] SECONDARY = {OUTER, EXTERNAL};

    /** Size in CSS px. */
    record Surface(double width, double height) { }

    /** What the OS reports for one display. {@code presentation} is the presentation category; id 0 is the default display. */
    record DisplayInfo(int id, int widthPx, int heightPx, float density, boolean presentation) { }

    /** The rear display: not listed when the device does not offer it, {@code UNAVAILABLE} when offered but not usable now. */
    enum Rear { NONE, UNAVAILABLE, AVAILABLE }

    record Action(boolean open, String region) { }

    record Result(boolean ok, String code) {
        static final Result OK = new Result(true, null);
    }

    private Surface external;
    private Rear rear = Rear.NONE;
    private Surface outer;
    private boolean secondariesOff;
    private boolean rearPending;
    private final Map<String, String> wanted = new LinkedHashMap<>();
    /** Open regions; the value is whether the page has finished loading. */
    private final Map<String, Boolean> open = new HashMap<>();

    /** The one external display used: the first presentation display that is not the default and not {@code excludeId}. */
    static DisplayInfo pickExternal(List<DisplayInfo> displays, int excludeId) {
        for (DisplayInfo display : displays) {
            if (display.presentation() && display.id() != 0 && display.id() != excludeId) return display;
        }
        return null;
    }

    /** The op id the contract allows: 1 to 100 characters. An op without one gets no reply. */
    static boolean validId(String id) { return id != null && !id.isEmpty() && id.length() <= 100; }

    static Surface surface(int widthPx, int heightPx, float density) {
        return new Surface(LayoutModel.css(widthPx, density), LayoutModel.css(heightPx, density));
    }

    /** Null when no external display is connected. It is forgotten with the display: assign again after the next event. */
    void setExternal(Surface next) {
        external = next;
        if (next == null) wanted.remove(EXTERNAL);
    }

    void setRear(Rear status, Surface size) {
        rear = status;
        outer = status == Rear.NONE ? null : size;
    }

    /**
     * A rear session was requested but its display id is not known yet. Until it is, the external pick must not change:
     * an OEM may report the rear panel as a presentation display.
     */
    void setRearPending(boolean pending) { rearPending = pending; }

    boolean rearPending() { return rearPending; }

    /** Kiosk and other locked types keep every secondary off (D-K3): regions stay listed, unavailable. */
    void setSecondariesOff(boolean off) { secondariesOff = off; }

    boolean available(String region) {
        if (secondariesOff) return false;
        return region.equals(EXTERNAL) ? external != null : outer != null && rear == Rear.AVAILABLE;
    }

    /** Appends {@code outer} and {@code external} to a {@code displays} event. An absent region is not listed. */
    JSONObject addRegions(JSONObject event) {
        JSONArray regions = event.optJSONArray("regions");
        if (regions == null) return event;
        if (outer != null) regions.put(region(OUTER, "rearArea", outer));
        if (external != null) regions.put(region(EXTERNAL, "presentation", external));
        return event;
    }

    private JSONObject region(String id, String kind, Surface size) {
        boolean usable = available(id);
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "id", id); ReaderContext.put(json, "kind", kind);
        ReaderContext.put(json, "width", size.width()); ReaderContext.put(json, "height", size.height());
        ReaderContext.put(json, "available", usable);
        if (!usable) ReaderContext.put(json, "reason", "notOffered");
        return json;
    }

    /**
     * A full mapping: a region left out goes off. Any refusal applies nothing. {@code UNSUPPORTED} for a bad shape or
     * a region that is not secondary, {@code UNSUPPORTED_ROLE} for any role but customer or off,
     * {@code REGION_UNAVAILABLE} for customer on a region that is not listed or not usable.
     */
    Result assign(Object assign) {
        if (!(assign instanceof JSONObject map)) return new Result(false, "UNSUPPORTED");
        Map<String, String> next = new LinkedHashMap<>();
        for (Iterator<String> keys = map.keys(); keys.hasNext();) {
            String key = keys.next();
            if (!(key.equals(OUTER) || key.equals(EXTERNAL)) || !(map.opt(key) instanceof String role)) {
                return new Result(false, "UNSUPPORTED");
            }
            next.put(key, role);
        }
        for (String role : next.values()) {
            if (!role.equals(CUSTOMER) && !role.equals("off")) return new Result(false, "UNSUPPORTED_ROLE");
        }
        for (Map.Entry<String, String> entry : next.entrySet()) {
            if (entry.getValue().equals(CUSTOMER) && !available(entry.getKey())) return new Result(false, "REGION_UNAVAILABLE");
        }
        wanted.clear();
        for (Map.Entry<String, String> entry : next.entrySet()) {
            if (entry.getValue().equals(CUSTOMER)) wanted.put(entry.getKey(), CUSTOMER);
        }
        return Result.OK;
    }

    /** What to open or close so the open regions match what is wanted and usable. Assumes each action succeeds. */
    List<Action> reconcile() {
        List<Action> actions = new ArrayList<>();
        for (String region : SECONDARY) {
            boolean should = wanted.containsKey(region) && available(region);
            boolean isOpen = open.containsKey(region);
            if (should && !isOpen) { open.put(region, false); actions.add(new Action(true, region)); }
            else if (!should && isOpen) { open.remove(region); actions.add(new Action(false, region)); }
        }
        return actions;
    }

    /** Closes every open region but keeps what is wanted: the next {@link #reconcile} reopens it (activity stopped). */
    List<Action> suspend() {
        List<Action> actions = new ArrayList<>();
        for (String region : SECONDARY) {
            if (open.remove(region) != null) actions.add(new Action(false, region));
        }
        return actions;
    }

    /** Marks the page in {@code region} loaded or not; false when the region is not open. */
    boolean loaded(String region, boolean done) {
        if (!open.containsKey(region)) return false;
        open.put(region, done);
        return true;
    }

    /** The surface is gone without being asked (display removed, session ended, renderer lost, open failed). */
    void gone(String region) {
        open.remove(region);
        wanted.remove(region);
    }

    /** The main page ended: every wish is forgotten and every secondary closes. */
    List<Action> reset() {
        wanted.clear();
        return reconcile();
    }

    /** Everything a {@code displays} or {@code capabilities} report shows; equal before and after means nothing to send. */
    String signature() {
        return external + "|" + outer + "|" + rear + "|" + secondariesOff + "|" + new java.util.TreeMap<>(open) + "|" + wanted;
    }

    boolean isOpen(String region) { return open.containsKey(region); }

    /** Regions whose page has loaded, in a fixed order. */
    List<String> loadedRegions() {
        List<String> out = new ArrayList<>();
        for (String region : SECONDARY) if (Boolean.TRUE.equals(open.get(region))) out.add(region);
        return out;
    }

    /** The JSON text to hand the secondary page, or null when the message must be dropped. */
    String route(String region, Object message) {
        if (!Boolean.TRUE.equals(open.get(region)) || message == null || message == JSONObject.NULL) return null;
        if (jsonBytes(message) > POST_MAX_BYTES) return null;
        return message instanceof String s ? JSONObject.quote(s) : message.toString();
    }

    /** UTF-8 bytes of JSON.stringify(value), which the contract counts: a slash is not escaped. */
    static int jsonBytes(Object value) {
        return jsonText(value, new StringBuilder()).toString().getBytes(StandardCharsets.UTF_8).length;
    }

    private static StringBuilder jsonText(Object value, StringBuilder out) {
        if (value == null || value == JSONObject.NULL) return out.append("null");
        if (value instanceof JSONObject object) {
            out.append('{');
            boolean first = true;
            for (Iterator<String> keys = object.keys(); keys.hasNext();) {
                String key = keys.next();
                if (!first) out.append(',');
                first = false;
                jsonString(key, out).append(':');
                jsonText(object.opt(key), out);
            }
            return out.append('}');
        }
        if (value instanceof JSONArray array) {
            out.append('[');
            for (int i = 0; i < array.length(); i++) {
                if (i > 0) out.append(',');
                jsonText(array.opt(i), out);
            }
            return out.append(']');
        }
        if (value instanceof String s) return jsonString(s, out);
        if (value instanceof Double || value instanceof Float) {
            double d = ((Number) value).doubleValue();
            if (Double.isNaN(d) || Double.isInfinite(d)) return out.append("null");
            return d == Math.rint(d) && Math.abs(d) < 1e21 ? out.append((long) d) : out.append(d);
        }
        return out.append(value);
    }

    private static StringBuilder jsonString(String s, StringBuilder out) {
        out.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\b' -> out.append("\\b");
                case '\f' -> out.append("\\f");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> {
                    boolean lone = Character.isHighSurrogate(c) ? !(i + 1 < s.length() && Character.isLowSurrogate(s.charAt(i + 1)))
                        : Character.isLowSurrogate(c) && !(i > 0 && Character.isHighSurrogate(s.charAt(i - 1)));
                    if (c < 0x20 || lone) out.append(String.format("\\u%04x", (int) c));
                    else out.append(c);
                }
            }
        }
        return out.append('"');
    }

    /**
     * Whether a role-page request is refused: any cross-origin main-frame load, and any cross-origin load of a document
     * (an {@code Accept} that asks for HTML) in a subframe. Cross-origin images, fonts and scripts pass.
     */
    static boolean blocked(String origin, String requestOrigin, boolean mainFrame, Map<String, String> headers) {
        if (origin.equals(requestOrigin)) return false;
        if (mainFrame) return true;
        if (headers == null) return false;
        for (Map.Entry<String, String> header : headers.entrySet()) {
            if (header.getKey().equalsIgnoreCase("accept") && header.getValue() != null
                && header.getValue().toLowerCase(java.util.Locale.ROOT).contains("text/html")) return true;
        }
        return false;
    }

    /**
     * The validated {@code customerBranding} relay, or null when the op must be dropped. The shape is the contract's:
     * exactly {@code name} (trimmed, 1 to 120 characters), {@code accent} ({@code #rrggbb} or null) and
     * {@code logoSha} (64 lowercase hex or null); {@code sound}, when present, is a boolean. A top-level {@code timeZone}
     * that passes {@link #validTimeZone} is relayed; any other value is dropped without dropping the op.
     */
    static JSONObject branding(JSONObject message) {
        JSONObject in = message.optJSONObject("branding");
        if (in == null || in.length() != 3) return null;
        if (!(in.opt("name") instanceof String raw)) return null;
        String name = raw.trim();
        if (name.isEmpty() || name.length() > 120) return null;
        Object accent = in.opt("accent"), logo = in.opt("logoSha");
        if (!(accent == JSONObject.NULL || accent instanceof String a && a.matches("#[0-9a-fA-F]{6}"))) return null;
        if (!(logo == JSONObject.NULL || logo instanceof String l && l.matches("[0-9a-f]{64}"))) return null;
        if (message.has("sound") && !(message.opt("sound") instanceof Boolean)) return null;
        JSONObject clean = new JSONObject();
        ReaderContext.put(clean, "name", name); ReaderContext.put(clean, "accent", accent); ReaderContext.put(clean, "logoSha", logo);
        JSONObject relay = new JSONObject();
        ReaderContext.put(relay, "op", "customerBranding"); ReaderContext.put(relay, "branding", clean);
        if (message.has("sound")) ReaderContext.put(relay, "sound", message.optBoolean("sound"));
        if (message.opt("timeZone") instanceof String zone && validTimeZone(zone)) ReaderContext.put(relay, "timeZone", zone);
        return relay.toString().getBytes(StandardCharsets.UTF_8).length > POST_MAX_BYTES ? null : relay;
    }

    /** Syntactic only, so iOS and Android agree; the display page checks the zone with Intl. */
    static boolean validTimeZone(String zone) {
        return zone.length() <= 64 && zone.matches("[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*");
    }

    /** {@code <origin>/scan?display-role=customer&region=<id>}: the role page, always on the trusted origin. */
    static String url(String origin, String region) {
        return origin + "/scan?display-role=" + CUSTOMER + "&region=" + region;
    }

    /** The {@code customerDisplay} capability: truthful about what can host a customer screen now. */
    JSONObject capability() {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "supported", true);
        ReaderContext.put(json, "available", available(OUTER) || available(EXTERNAL) || !open.isEmpty());
        ReaderContext.put(json, "active", !open.isEmpty());
        return json;
    }

    /** One {@code display} hardware entry per listed secondary region. */
    List<Hardware.Entry> hardware() {
        List<Hardware.Entry> out = new ArrayList<>();
        if (external != null) out.add(entry(EXTERNAL, "External display", false));
        if (outer != null) out.add(entry(OUTER, "Rear display", true));
        return out;
    }

    private Hardware.Entry entry(String region, String name, boolean builtIn) {
        boolean usable = available(region);
        String state = open.containsKey(region) ? "active" : usable ? "ready" : "unavailable";
        return new Hardware.Entry("display", "display-" + region, name, builtIn, true, state, null, null,
            usable ? null : "Not available now");
    }
}
