package im.plrs.passbook.reader;

import java.util.HashSet;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * What the shell knows about the page that is talking to it: negotiated version, features and the reply channel.
 * A hello from the trusted main frame always opens a session, whatever order the page-start callback and the
 * message arrive in. Trust comes from the frame origin the listener is registered for and from the URL the last
 * page start announced, never from the WebView's visible URL, which lags a commit.
 */
final class BridgeSession<R> {
    private boolean ready;
    private boolean pageTrusted;
    private int version = 1;
    private Set<String> features = Set.of();
    private R reply;

    /** A navigation began: the old page's session is gone; the new page counts as trusted only on the configured origin. */
    void pageStarted(boolean trustedUrl) {
        clear();
        pageTrusted = trustedUrl;
    }

    void clear() {
        ready = false;
        pageTrusted = false;
        version = 1;
        features = Set.of();
        reply = null;
    }

    /**
     * Takes one message from the trusted main frame. True: it belongs to a ready session and the handlers get it.
     * A hello resets the negotiation, adopts its reply channel and marks the page trusted.
     */
    boolean accept(JSONObject json, R proxy) {
        boolean hello = json.optString("op").equals("hello");
        int sent = versionOf(json, hello, version);
        if (sent != 1 && sent != 2) return false;
        if (hello) {
            reply = proxy;
            ready = true;
            pageTrusted = true;
            version = negotiate(sent, json.optJSONArray("versions"));
            features = features(json.optJSONArray("features"));
        } else if (sent != version && !(sent == 1 && json.optString("op").equals("stop"))) return false;
        return ready;
    }

    R replyChannel() { return canSend() ? reply : null; }
    boolean canSend() { return ready && pageTrusted && reply != null; }
    boolean isReady() { return ready && pageTrusted; }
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

    /** Additive hello features, for example scanAck. Unknown names are kept and ignored; at most sixteen, 32 characters each. */
    static Set<String> features(JSONArray offered) {
        if (offered == null) return Set.of();
        HashSet<String> names = new HashSet<>();
        for (int index = 0; index < offered.length() && index < 16; index++) {
            String name = offered.optString(index);
            if (!name.isEmpty() && name.length() <= 32) names.add(name);
        }
        return Set.copyOf(names);
    }
}
