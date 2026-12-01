package im.plrs.passbook.reader;

import android.content.Intent;
import android.content.res.Configuration;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;

/**
 * One bridge feature. Register it in {@link HandlerRegistry}. Claim ops in {@link #ops()}; the router sends each
 * decoded message to the first handler that claims its op, and only while the activity is resumed (except
 * {@code hello}). Every hook is optional.
 */
interface BridgeHandler {
    /** Ops this handler serves. */
    default Set<String> ops() { return Set.of(); }
    /** Feature names advertised in {@code ready.features}, in order. Empty until the feature works. */
    default List<String> features() { return List.of(); }
    /** A claimed op arrived. Answer through {@code reply}. */
    default void handle(JSONObject message, BridgeEmitter reply) {}
    /** A page said hello: a new page session. Runs on every handler before {@code ready} is sent. */
    default void onHello() {}
    /** The page session ended (navigation, error, reload, renderer loss, destroy). */
    default void onReset() {}
    default void onResume() {}
    default void onPause() {}
    default void onNewIntent(Intent intent) {}
    default void onConfigurationChanged(Configuration next) {}
    default void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {}
    default void onDestroy() {}
}
