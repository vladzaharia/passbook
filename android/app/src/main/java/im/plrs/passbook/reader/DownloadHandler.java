package im.plrs.passbook.reader;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.URLUtil;
import androidx.activity.ComponentActivity;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import org.json.JSONObject;

/**
 * Downloads from the trusted page. https is fetched in the app by {@link DownloadFetcher} (the cookie never reaches
 * a system service); {@code blob:} is read in the page by {@link PageHelper}. Both land in app-private cache and are
 * offered through a share chooser, never written to shared storage. The page, the URL's origin and the
 * size are checked by {@link DownloadPolicy}; a device-mode policy that refuses downloads goes in front of
 * {@link #onDownload}.
 */
final class DownloadHandler implements BridgeHandler {
    private static final long KEEP_MS = 24L * 60 * 60 * 1000;

    private final ReaderContext ctx;
    private final PrintHandler print;
    private final PageHelper helper;
    private final ExecutorService io = Executors.newSingleThreadExecutor(r -> new Thread(r, "download-io"));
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
    @Override public void onDestroy() { assembler.reset(); io.shutdownNow(); }

    /** Entry point for a page download. */
    void onDownload(String url, String userAgent, String disposition, String mime, long length) {
        if (ctx.scanOnly()) { ctx.notice("That download was blocked."); return; }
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
        String cookie = CookieManager.getInstance().getCookie(url);
        run(() -> {
            File dir = null;
            try {
                String type = DownloadPolicy.cleanMime(mime);
                String name = DownloadPolicy.sanitizeName(URLUtil.guessFileName(url, disposition, type), type);
                if (DownloadPolicy.blockedType(name, type)) { notifyUi("That download was blocked."); return; }
                dir = shareDir();
                File file = new File(dir, name);
                DownloadFetcher.Result result = DownloadFetcher.fetch(url, cookie, userAgent, file, DownloadPolicy.MAX_DOWNLOAD_BYTES);
                String served = DownloadPolicy.cleanMime(result.mime());
                if (DownloadPolicy.blockedType(name, served)) { deleteTree(dir); notifyUi("That download was blocked."); return; }
                if (gone()) { Log.w("PassBook", "download.activity_gone"); deleteTree(dir); return; }
                offer(file, name, DownloadPolicy.shareMime(name, served));
            } catch (DownloadFetcher.FetchException failure) {
                Log.w("PassBook", failure.code);
                deleteTree(dir);
                notifyUi("download.too_large".equals(failure.code) ? "That file is too large to download." : "Could not download the file.");
            } catch (IOException | RuntimeException failure) {
                Log.w("PassBook", "download.failed " + failure.getClass().getSimpleName());
                deleteTree(dir);
                notifyUi("Could not download the file.");
            }
        });
    }

    private void run(Runnable task) {
        try { io.execute(task); }
        catch (RejectedExecutionException closed) { Log.w("PassBook", "download.activity_gone"); }
    }

    private boolean gone() { return ctx.activity.isFinishing() || ctx.activity.isDestroyed(); }

    private void notifyUi(String text) {
        if (gone()) return;
        ctx.activity.runOnUiThread(() -> ctx.notice(text));
    }

    private void onBlobMessage(JSONObject message) {
        if (ctx.scanOnly()) { assembler.reset(); return; }
        BlobAssembler.Outcome outcome = assembler.accept(message);
        switch (outcome.status()) {
            case MORE -> { }
            case REFUSED -> ctx.notice("TOO_LARGE".equals(outcome.reason()) ? "That file is too large to download." : "Could not read the download.");
            case DONE -> {
                BlobAssembler.Blob blob = outcome.blob();
                if (DownloadPolicy.blockedType(blob.name(), blob.mime())) { ctx.notice("That download was blocked."); return; }
                run(() -> share(blob));
            }
        }
    }

    private void share(BlobAssembler.Blob blob) {
        File dir = null;
        try {
            dir = shareDir();
            File file = new File(dir, blob.name());
            try (FileOutputStream out = new FileOutputStream(file)) { out.write(blob.bytes()); }
            if (gone()) { Log.w("PassBook", "download.activity_gone"); deleteTree(dir); return; }
            offer(file, blob.name(), DownloadPolicy.shareMime(blob.name(), blob.mime()));
        } catch (IOException | RuntimeException failure) {
            Log.w("PassBook", "download.save_failed " + failure.getClass().getSimpleName());
            deleteTree(dir);
            notifyUi("Could not save the download.");
        }
    }

    /** One private folder per share, so a second share cannot overwrite a pending one. */
    private File shareDir() throws IOException {
        File root = new File(ctx.activity.getCacheDir(), "downloads");
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("cache");
        prune(root);
        File dir = new File(root, UUID.randomUUID().toString());
        if (!dir.mkdir()) throw new IOException("cache");
        return dir;
    }

    /** Hands a private file to the user through the share sheet; it never goes to shared storage. */
    private void offer(File file, String name, String mime) {
        Uri uri = FileProvider.getUriForFile(ctx.activity, ctx.activity.getPackageName() + ".files", file);
        Intent send = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(name, uri));
        ctx.activity.runOnUiThread(() -> {
            try { ctx.activity.startActivity(Intent.createChooser(send, name)); }
            catch (RuntimeException failure) {
                Log.w("PassBook", "download.no_target");
                ctx.notice("No app can take that file.");
            }
        });
    }

    private static void prune(File root) {
        File[] entries = root.listFiles();
        if (entries == null) return;
        long cutoff = System.currentTimeMillis() - KEEP_MS;
        for (File entry : entries) if (entry.lastModified() < cutoff) deleteTree(entry);
    }

    private static void deleteTree(File file) {
        if (file == null) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }
}
