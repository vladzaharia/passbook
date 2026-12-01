package im.plrs.passbook.reader;

import android.util.Log;
import java.util.Set;
import org.json.JSONObject;

/**
 * Ops nothing serves yet. customerDisplay.available is false, so the web should not send the customer ops, and
 * nfcRead is the one-shot read that reader mode already covers. Nothing to tell the operator.
 * Register last: a handler that claims one of these ahead of it wins.
 */
final class IgnoredOpsHandler implements BridgeHandler {
    @Override public boolean fallback() { return true; }
    @Override public Set<String> ops() { return Set.of("nfcRead", "customerStatus", "customerBranding"); }
    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        Log.d("PassBook", "bridge.op_ignored op=" + message.optString("op"));
    }
}
