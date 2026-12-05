package im.plrs.passbook.reader;

import android.util.Log;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.text.InputType;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.widget.EditText;
import androidx.activity.ComponentActivity;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import android.content.Intent;

/**
 * Web chrome for the trusted page: the file chooser (honouring the page's accept types) and native JS alert, confirm
 * and prompt dialogs. A page that is not the configured trusted origin, or the app in the background, gets a cancel.
 * Popups are handled by {@link NavigationHandler}. A device-mode policy that refuses these goes in front of
 * {@link #chooseFile} and the {@link #dialogs}.
 */
final class WebChromeHandler implements BridgeHandler {
    static final int MAX_MESSAGE = 1000;

    private final ReaderContext ctx;
    private ActivityResultLauncher<Intent> launcher;
    private ValueCallback<Uri[]> pending;
    private AlertDialog dialog;

    WebChromeHandler(ReaderContext ctx) { this.ctx = ctx; }

    @Override public void onCreate(ComponentActivity activity) {
        launcher = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            ValueCallback<Uri[]> callback = pending;
            pending = null;
            if (callback != null) callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.getResultCode(), result.getData()));
        });
        ctx.webHooks.fileChooser = this::chooseFile;
        ctx.webHooks.dialogs = dialogs;
    }

    @Override public void onReset() { cancelChooser(); if (dialog != null) dialog.cancel(); }
    @Override public void onDestroy() { cancelChooser(); if (dialog != null) dialog.cancel(); }

    private void cancelChooser() {
        ValueCallback<Uri[]> callback = pending;
        pending = null;
        if (callback != null) callback.onReceiveValue(null);
    }

    /** The chooser opens only on a trusted page and never on a locked device (review-a10 N4). */
    static boolean chooserAllowed(boolean launcherReady, boolean trustedPage, boolean scanOnly) { return launcherReady && trustedPage && !scanOnly; }

    /** Entry point for the file chooser. */
    boolean chooseFile(WebView web, ValueCallback<Uri[]> callback, WebChromeClient.FileChooserParams params) {
        cancelChooser();
        if (!chooserAllowed(launcher != null, ctx.trustedPage(), ctx.scanOnly())) { callback.onReceiveValue(null); return true; }
        pending = callback;
        try { launcher.launch(params.createIntent()); }
        catch (ActivityNotFoundException | SecurityException exception) {
            Log.w("PassBook", "chooser.start_failed");
            cancelChooser();
        }
        return true;
    }

    private final WebSurface.Hooks.JsDialogs dialogs = new WebSurface.Hooks.JsDialogs() {
        @Override public boolean alert(WebView web, String url, String message, JsResult result) {
            return show(url, message, null, result, false);
        }
        @Override public boolean confirm(WebView web, String url, String message, JsResult result) {
            return show(url, message, null, result, true);
        }
        @Override public boolean prompt(WebView web, String url, String message, String defaultValue, JsPromptResult result) {
            return show(url, message, defaultValue == null ? "" : defaultValue, result, true);
        }
    };

    private boolean show(String url, String message, String promptDefault, JsResult result, boolean cancellable) {
        if (!ctx.trustedPage() || ctx.activity.isFinishing() || ctx.config == null || !ctx.config.origin().equals(ReaderConfig.originOf(url))) {
            result.cancel();
            return true;
        }
        if (dialog != null) dialog.cancel();
        String text = message == null ? "" : message.length() > MAX_MESSAGE ? message.substring(0, MAX_MESSAGE) + "..." : message;
        AlertDialog.Builder builder = new AlertDialog.Builder(ctx.activity).setTitle(ReaderConfig.originOf(url).replace("https://", "")).setMessage(text);
        EditText input = null;
        if (promptDefault != null) {
            input = new EditText(ctx.activity);
            input.setInputType(InputType.TYPE_CLASS_TEXT);
            input.setText(promptDefault);
            builder.setView(input);
        }
        final EditText field = input;
        builder.setPositiveButton(android.R.string.ok, (d, which) -> {
            if (field != null && result instanceof JsPromptResult prompt) prompt.confirm(field.getText().toString());
            else result.confirm();
        });
        if (cancellable) builder.setNegativeButton(android.R.string.cancel, (d, which) -> result.cancel());
        builder.setOnCancelListener(d -> result.cancel());
        AlertDialog shown = builder.create();
        shown.setOnDismissListener(d -> { if (dialog == shown) dialog = null; });
        dialog = shown;
        shown.show();
        return true;
    }
}
