package im.plrs.passbook.reader;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.view.KeyEvent;
import androidx.activity.ComponentActivity;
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
    /** The WebView began loading a page. */
    default void onPageStarted() {}
    /** The WebView finished loading a page, or failed to. */
    default void onPageEnded() {}
    /** True for a catch-all that may share ops with other handlers; it is skipped by the duplicate-op check. */
    default boolean fallback() { return false; }
    /** After {@code super.onCreate}, before STARTED: register an ActivityResultLauncher here. The activity is the LifecycleOwner. */
    default void onCreate(ComponentActivity activity) {}
    default void onStart() {}
    default void onResume() {}
    default void onPause() {}
    default void onStop() {}
    default void onSaveInstanceState(Bundle state) {}
    default void onWindowFocusChanged(boolean hasFocus) {}
    /** A key event reached the activity. Return true to consume it. */
    default boolean onKeyEvent(KeyEvent event) { return false; }
    /** Back was pressed. Return true to consume it; otherwise the WebView history, then the system, handle it. */
    default boolean onBackPressed() { return false; }
    /** The WebView's renderer died; the surface is about to be rebuilt. */
    default void onRendererGone(boolean crashed) {}
    default void onNewIntent(Intent intent) {}
    default void onConfigurationChanged(Configuration next) {}
    default void onRequestPermissionsResult(int request, String[] permissions, int[] grants) {}
    default void onDestroy() {}
}
