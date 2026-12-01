package im.plrs.passbook.reader;

import org.json.JSONObject;

/** What a handler may do to the page. The WebView-backed one is {@link WebSurface}; tests capture instead. */
interface BridgeEmitter {
    /** Posts a message to the page. False when no trusted page is connected. */
    boolean send(JSONObject message);
    /** Negotiated wire version for the current page session (1 until a v2 hello). */
    int version();
    /** True when the page listed this feature in its hello. */
    boolean feature(String name);
    boolean isReady();
}
