package im.plrs.passbook.reader;

import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the shell knows about the page that is talking to it: negotiated version, features and the reply channel.
 * A hello from the trusted main frame opens a session, also when it arrives before its own page-start callback.
 * Trust comes from the frame origin the listener is registered for and from the URL the last page start announced,
 * never from the WebView's visible URL, which lags a commit. A hello promotes an unknown page to trusted; it never
 * overrides a page start that named an untrusted URL.
 */
final class BridgeSession<R> {
    /** Mirrors {@code MAX_BRIDGE_FEATURES} in {@code native-shell.ts}; a drift test reads it. */
    static final int MAX_FEATURES = 32;
    static final int MAX_FEATURE_NAME = 32;
    private enum Page { UNKNOWN, TRUSTED, UNTRUSTED }

    private boolean ready;
    private Page page = Page.UNKNOWN;
    private int version = 1;
    private Set<String> features = Set.of();
    private R reply;
    /** Hellos that came before their page start (none seen since a clear, or a second reply channel): starts still to come. */
    private int earlyStarts;

    /**
     * A navigation began: the old page's session is gone, and the new page counts as trusted only on the configured
     * origin. Returns true when the session was kept because a hello for this very document arrived first.
     */
    boolean pageStarted(boolean trustedUrl) {
        if (trustedUrl && earlyStarts > 0) {
            earlyStarts--;
            page = Page.TRUSTED;
            return true;
        }
        clear();
        page = trustedUrl ? Page.TRUSTED : Page.UNTRUSTED;
        return false;
    }

    void clear() {
        ready = false;
        page = Page.UNKNOWN;
        version = 1;
        features = Set.of();
        reply = null;
        earlyStarts = 0;
    }

    /**
     * Takes one message from the trusted main frame. True: it belongs to a ready session and the handlers get it.
     * A hello resets the negotiation and adopts its reply channel; it is refused on a page that started untrusted.
     */
    boolean accept(JSONObject json, R proxy) {
        boolean hello = json.optString("op").equals("hello");
        if (SharedSunProtocol.operation(json.optString("op")) && (reply != proxy || !feature(SharedSunProtocol.CAPTURE)))
            return false;
        int sent = versionOf(json, hello, version);
        if (sent != 1 && sent != 2) return false;
        if (hello) {
            if (page == Page.UNTRUSTED) return false;
            if (page == Page.UNKNOWN || (ready && reply != null && reply != proxy)) earlyStarts++;
            reply = proxy;
            ready = true;
            page = Page.TRUSTED;
            version = negotiate(sent, json.optJSONArray("versions"));
            features = features(json.optJSONArray("features"));
        } else if (sent != version && !(sent == 1 && json.optString("op").equals("stop"))) return false;
        return ready;
    }

    R replyChannel() { return canSend() ? reply : null; }
    boolean canSend() { return ready && page == Page.TRUSTED && reply != null; }
    boolean isReady() { return ready && page == Page.TRUSTED; }
    int version() { return version; }
    boolean feature(String name) { return features.contains(name); }

    /** The contract makes {@code version} optional: a message without one speaks the negotiated version (v1 for a hello). */
    static int versionOf(JSONObject json, boolean hello, int negotiated) {
        return json.has("version") ? json.optInt("version") : (hello ? 1 : negotiated);
    }

    /** The highest version both sides speak: 2 only when the web offered it; a v1 hello stays v1. */
    static int negotiate(int sent, JSONArray offered) {
        if (sent != 2 || offered == null) return 1;
        for (int index = 0; index < offered.length(); index++) if (offered.optInt(index) == 2) return 2;
        return 1;
    }

    /** Additive hello features, for example scanAck. Unknown names are kept and ignored; at most 32, 32 characters each. */
    static Set<String> features(JSONArray offered) {
        if (offered == null) return Set.of();
        HashSet<String> names = new HashSet<>();
        for (int index = 0; index < offered.length() && index < MAX_FEATURES; index++) {
            String name = offered.optString(index);
            if (!name.isEmpty() && name.length() <= MAX_FEATURE_NAME) names.add(name);
        }
        return Set.copyOf(names);
    }
}
