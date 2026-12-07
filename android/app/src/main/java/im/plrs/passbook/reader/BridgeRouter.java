package im.plrs.passbook.reader;

import android.content.Intent;
import android.content.res.Configuration;
import android.os.Bundle;
import android.util.Log;
import android.view.KeyEvent;
import androidx.activity.ComponentActivity;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Predicate;
import org.json.JSONObject;

/**
 * Sends decoded bridge messages to the handler that claims their op, and fans lifecycle out to every handler.
 * A handler that throws in a fan-out is logged and skipped; the rest still run.
 */
final class BridgeRouter {
    private final List<BridgeHandler> handlers;
    private final BooleanSupplier active;
    private final Consumer<String> unclaimed;
    private Predicate<JSONObject> gate = message -> true;

    /**
     * @param active    false while the activity is not resumed: only {@code hello} is served then
     * @param unclaimed called with the op when no handler claims it
     */
    BridgeRouter(List<BridgeHandler> handlers, BooleanSupplier active, Consumer<String> unclaimed) {
        this.handlers = List.copyOf(handlers);
        this.active = active;
        this.unclaimed = unclaimed;
        if (BuildConfig.DEBUG) requireUniqueOps(this.handlers);
    }

    /** Two handlers claiming one op is a wiring mistake: the second would never run. Fallback handlers are exempt. */
    static void requireUniqueOps(List<BridgeHandler> handlers) {
        Map<String, String> owners = new HashMap<>();
        for (BridgeHandler handler : handlers) {
            if (handler.fallback()) continue;
            for (String op : handler.ops()) {
                String other = owners.put(op, handler.getClass().getSimpleName());
                if (other != null) {
                    throw new IllegalStateException("Op " + op + " is claimed by " + other + " and "
                        + handler.getClass().getSimpleName());
                }
            }
        }
    }

    /** Asked after the active check and before any handler: false answers {@code NOT_PERMITTED} (device mode). */
    void gate(Predicate<JSONObject> allowed) { this.gate = allowed; }

    void dispatch(JSONObject message, BridgeEmitter reply) {
        String op = message.optString("op");
        boolean hello = op.equals("hello");
        if (hello) each("onHello", BridgeHandler::onHello);
        // brightness passes while inactive: its handler keeps the level for resume.
        if (!hello && !active.getAsBoolean() && !op.equals("brightness")) return;
        if (!hello && !gate.test(message)) {
            String id = message.optString("id", "");
            if (!id.isEmpty()) {
                JSONObject refusal = new JSONObject();
                ReaderContext.put(refusal, "version", reply.version());
                ReaderContext.put(refusal, "event", "shellResult");
                ReaderContext.put(refusal, "id", id);
                ReaderContext.put(refusal, "ok", false);
                ReaderContext.put(refusal, "code", "NOT_PERMITTED");
                reply.send(refusal);
            }
            return;
        }
        for (BridgeHandler handler : handlers) {
            if (handler.ops().contains(op)) { handler.handle(message, reply); return; }
        }
        unclaimed.accept(op);
    }

    /** Names for {@code ready.features} and {@code capabilities.features}: handler order, no duplicates. */
    List<String> features() {
        List<String> names = new ArrayList<>();
        for (BridgeHandler handler : handlers) {
            for (String name : handler.features()) if (!names.contains(name)) names.add(name);
        }
        return names;
    }

    private void each(String hook, Consumer<BridgeHandler> call) {
        for (BridgeHandler handler : handlers) {
            try { call.accept(handler); }
            catch (RuntimeException failure) { failed(hook, handler, failure); }
        }
    }

    /** The first handler to return true wins. */
    private boolean any(String hook, Predicate<BridgeHandler> call) {
        for (BridgeHandler handler : handlers) {
            try { if (call.test(handler)) return true; }
            catch (RuntimeException failure) { failed(hook, handler, failure); }
        }
        return false;
    }

    private static void failed(String hook, BridgeHandler handler, RuntimeException failure) {
        Log.e("PassBook", "bridge.handler_failed hook=" + hook + " handler=" + handler.getClass().getSimpleName(), failure);
    }

    void create(ComponentActivity activity) { each("onCreate", handler -> handler.onCreate(activity)); }
    void start() { each("onStart", BridgeHandler::onStart); }
    void reset() { each("onReset", BridgeHandler::onReset); }
    void resume() { each("onResume", BridgeHandler::onResume); }
    void pageStarted() { each("onPageStarted", BridgeHandler::onPageStarted); }
    void pageEnded() { each("onPageEnded", BridgeHandler::onPageEnded); }
    void pause() { each("onPause", BridgeHandler::onPause); }
    void stop() { each("onStop", BridgeHandler::onStop); }
    void saveInstanceState(Bundle state) { each("onSaveInstanceState", handler -> handler.onSaveInstanceState(state)); }
    void windowFocusChanged(boolean hasFocus) { each("onWindowFocusChanged", handler -> handler.onWindowFocusChanged(hasFocus)); }
    boolean keyEvent(KeyEvent event) { return any("onKeyEvent", handler -> handler.onKeyEvent(event)); }
    boolean backPressed() { return any("onBackPressed", BridgeHandler::onBackPressed); }
    void rendererGone(boolean crashed) { each("onRendererGone", handler -> handler.onRendererGone(crashed)); }
    void newIntent(Intent intent) { each("onNewIntent", handler -> handler.onNewIntent(intent)); }
    void configurationChanged(Configuration next) { each("onConfigurationChanged", handler -> handler.onConfigurationChanged(next)); }
    void permissionsResult(int request, String[] permissions, int[] grants) {
        each("onRequestPermissionsResult", handler -> handler.onRequestPermissionsResult(request, permissions, grants));
    }
    void destroy() { each("onDestroy", BridgeHandler::onDestroy); }
}
