package im.plrs.passbook.reader;

import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import androidx.activity.ComponentActivity;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import org.json.JSONObject;

/**
 * Downloads from the trusted page. https goes to the system DownloadManager; {@code blob:} is read in the page by
 * {@link PageHelper}, written to the app cache and offered through a share chooser. The page, the URL's origin and the
 * size are checked by {@link DownloadPolicy}; a device-mode policy that refuses downloads goes in front of
 * {@link #onDownload}.
 */
final class DownloadHandler implements BridgeHandler {
    private static final long KEEP_MS = 24L * 60 * 60 * 1000;

    private final ReaderContext ctx;
    private final PrintHandler print;
    private final PageHelper helper;
    private final BlobAssembler assembler = new BlobAssembler(DownloadPolicy.MAX_BLOB_BYTES);

    DownloadHandler(ReaderContext ctx) {
        this.ctx = ctx;
        print = new PrintHandler(ctx);
        helper = new PageHelper(ctx, print::print, this::onBlobMessage);
    }

    @Override public void onCreate(ComponentActivity activity) {
        ctx.webHooks.download = this::onDownload;
        ctx.webAttached = helper::ensure;
    }
    @Override public void onStart() { helper.ensure(); }
    @Override public void onPageStarted() { helper.ensure(); }
    @Override public void onReset() { assembler.reset(); }
    @Override public void onDestroy() { assembler.reset(); }

    /** Entry point for a page download. */
    void onDownload(String url, String userAgent, String disposition, String mime, long length) {
        if (ctx.web == null || ctx.config == null) return;
        DownloadPolicy.Kind kind = DownloadPolicy.decide(url, ctx.trustedPage(), ctx.config.origin(), BuildConfig.DEV_ORIGIN, length);
        switch (kind) {
            case HTTPS -> enqueue(url, userAgent, disposition, mime);
            case BLOB -> ctx.web.view.evaluateJavascript(PageHelper.readScript(url, mime, DownloadPolicy.MAX_BLOB_BYTES), null);
            case REFUSED_SIZE -> ctx.notice("That file is too large to download.");
            default -> ctx.notice("That download was blocked.");
        }
    }

    private void enqueue(String url, String userAgent, String disposition, String mime) {
        try {
            String type = DownloadPolicy.cleanMime(mime);
            String name = DownloadPolicy.sanitizeName(URLUtil.guessFileName(url, disposition, type), type);
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
            request.setMimeType(type);
            String cookie = CookieManager.getInstance().getCookie(url);
            if (cookie != null) request.addRequestHeader("Cookie", cookie);
            if (userAgent != null) request.addRequestHeader("User-Agent", userAgent);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                request.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
            } else {
                request.setDestinationInExternalFilesDir(ctx.activity, Environment.DIRECTORY_DOWNLOADS, name);
            }
            DownloadManager manager = (DownloadManager) ctx.activity.getSystemService(android.content.Context.DOWNLOAD_SERVICE);
            if (manager == null) { ctx.notice("Downloads are not available."); return; }
            manager.enqueue(request);
            ctx.notice("Downloading " + name);
        } catch (RuntimeException exception) {
            ctx.notice("Could not start the download.");
        }
    }

    private void onBlobMessage(JSONObject message) {
        BlobAssembler.Outcome outcome = assembler.accept(message);
        switch (outcome.status()) {
            case MORE -> { }
            case REFUSED -> ctx.notice("TOO_LARGE".equals(outcome.reason()) ? "That file is too large to download." : "Could not read the download.");
            case DONE -> {
                BlobAssembler.Blob blob = outcome.blob();
                new Thread(() -> share(blob), "blob-download").start();
            }
        }
    }

    private void share(BlobAssembler.Blob blob) {
        try {
            File dir = new File(ctx.activity.getCacheDir(), "downloads");
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IOException("cache");
            prune(dir);
            File file = new File(dir, blob.name());
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(blob.bytes()); }
            Uri uri = FileProvider.getUriForFile(ctx.activity, ctx.activity.getPackageName() + ".files", file);
            Intent send = new Intent(Intent.ACTION_SEND).setType(blob.mime()).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.setClipData(ClipData.newRawUri(blob.name(), uri));
            ctx.activity.runOnUiThread(() -> {
                try { ctx.activity.startActivity(Intent.createChooser(send, blob.name())); }
                catch (RuntimeException exception) { ctx.notice("No app can take that file."); }
            });
        } catch (IOException | RuntimeException exception) {
            ctx.activity.runOnUiThread(() -> ctx.notice("Could not save the download."));
        }
    }

    private static void prune(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - KEEP_MS;
        for (File file : files) if (file.lastModified() < cutoff) file.delete();
    }
}
