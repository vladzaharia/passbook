package im.plrs.passbook.reader;

import android.content.Intent;
import android.content.res.Configuration;
import java.util.ArrayList;
import java.util.List;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import org.json.JSONObject;

/** Sends decoded bridge messages to the handler that claims their op, and fans lifecycle out to every handler. */
final class BridgeRouter {
    private final List<BridgeHandler> handlers;
    private final BooleanSupplier active;
    private final Consumer<String> unclaimed;

    /**
     * @param active    false while the activity is not resumed: only {@code hello} is served then
     * @param unclaimed called with the op when no handler claims it
     */
    BridgeRouter(List<BridgeHandler> handlers, BooleanSupplier active, Consumer<String> unclaimed) {
        this.handlers = List.copyOf(handlers);
        this.active = active;
        this.unclaimed = unclaimed;
    }

    void dispatch(JSONObject message, BridgeEmitter reply) {
        String op = message.optString("op");
        boolean hello = op.equals("hello");
        if (hello) for (BridgeHandler handler : handlers) handler.onHello();
        if (!hello && !active.getAsBoolean()) return;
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

    void reset() { for (BridgeHandler handler : handlers) handler.onReset(); }
    void resume() { for (BridgeHandler handler : handlers) handler.onResume(); }
    void pause() { for (BridgeHandler handler : handlers) handler.onPause(); }
    void newIntent(Intent intent) { for (BridgeHandler handler : handlers) handler.onNewIntent(intent); }
    void configurationChanged(Configuration next) {
        for (BridgeHandler handler : handlers) handler.onConfigurationChanged(next);
    }
    void permissionsResult(int request, String[] permissions, int[] grants) {
        for (BridgeHandler handler : handlers) handler.onRequestPermissionsResult(request, permissions, grants);
    }
    void destroy() { for (BridgeHandler handler : handlers) handler.onDestroy(); }
}
