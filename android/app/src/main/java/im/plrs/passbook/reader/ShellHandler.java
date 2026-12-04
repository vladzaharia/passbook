package im.plrs.passbook.reader;

import android.util.Log;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;
import org.json.JSONObject;

/**
 * {@code openSettings} and {@code openWindow} (feature shell). Only a trusted page on the configured origin can use
 * them. A later device-mode policy that refuses these on a locked profile goes in front of {@link #handle}.
 */
final class ShellHandler implements BridgeHandler {
    static final String FEATURE = "shell";
    static final String EXTRA_URL = "im.plrs.passbook.reader.URL";

    /** What the OS does; a fake in tests. Both return false when nothing can take the request. */
    interface Platform {
        boolean openSettings(String target);
        boolean openWindow(String url);
    }

    private final ReaderContext ctx;
    private final Platform platform;
    private final BooleanSupplier pageTrusted;
    private final String devOrigin;

    ShellHandler(ReaderContext ctx) { this(ctx, new AndroidPlatform(ctx), ctx::trustedPage, BuildConfig.DEV_ORIGIN); }

    ShellHandler(ReaderContext ctx, Platform platform, BooleanSupplier pageTrusted, String devOrigin) {
        this.ctx = ctx; this.platform = platform; this.pageTrusted = pageTrusted; this.devOrigin = devOrigin;
    }

    @Override public Set<String> ops() { return Set.of("openSettings", "openWindow"); }

    @Override public List<String> features() {
        return ctx.config != null && TrustedOrigin.isTrusted(ctx.config.origin(), devOrigin) ? List.of(FEATURE) : List.of();
    }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        String id = message.optString("id", "");
        if (!ShellPolicy.validId(id)) return;
        String op = message.optString("op", "");
        if (!pageTrusted.getAsBoolean()) { result(reply, id, "UNSUPPORTED"); return; }
        if (op.equals("openSettings")) {
            String target = message.optString("target", "");
            if (!ShellPolicy.SETTINGS_TARGETS.contains(target)) { result(reply, id, "NO_TARGET"); return; }
            result(reply, id, platform.openSettings(target) ? null : "NO_TARGET");
            return;
        }
        String url = ShellPolicy.windowUrl(ctx.config == null ? null : ctx.config.origin(),
            message.optString("kind", null), message.optString("path", null));
        if (url == null) { result(reply, id, "PATH_REFUSED"); return; }
        result(reply, id, platform.openWindow(url) ? null : "NO_WINDOW");
    }

    private void result(BridgeEmitter reply, String id, String code) {
        JSONObject out = ctx.message("shellResult");
        ReaderContext.put(out, "id", id);
        ReaderContext.put(out, "ok", code == null);
        if (code != null) ReaderContext.put(out, "code", code);
        reply.send(out);
    }

    private static final class AndroidPlatform implements Platform {
        private final ReaderContext ctx;
        AndroidPlatform(ReaderContext ctx) { this.ctx = ctx; }

        @Override public boolean openSettings(String target) {
            Intent intent;
            switch (target) {
                case "shell" -> intent = new Intent(ctx.activity, MainActivity.class).setAction(MainActivity.ACTION_OPEN_SETTINGS);
                case "bluetooth" -> intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                case "nfc" -> intent = new Intent(Settings.ACTION_NFC_SETTINGS);
                default -> intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", ctx.activity.getPackageName(), null));
            }
            return start(intent);
        }

        @Override public boolean openWindow(String url) {
            if (AuxActivity.open() >= AuxActivity.MAX_OPEN) { Log.w("PassBook", "shell.windows_capped"); return false; }
            Intent intent = new Intent(ctx.activity, AuxActivity.class).putExtra(EXTRA_URL, url)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_MULTIPLE_TASK | Intent.FLAG_ACTIVITY_LAUNCH_ADJACENT);
            return start(intent);
        }

        private boolean start(Intent intent) {
            try { ctx.activity.startActivity(intent); return true; }
            catch (ActivityNotFoundException | SecurityException exception) {
                Log.w("PassBook", "shell.start_failed");
                return false;
            }
        }
    }
}
