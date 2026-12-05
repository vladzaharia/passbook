package im.plrs.passbook.reader;

import android.content.Context;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.webkit.WebView;

/** window.print() for the trusted page: the system print dialog for the current WebView. */
final class PrintHandler {
    private final ReaderContext ctx;

    PrintHandler(ReaderContext ctx) { this.ctx = ctx; }

    /** Entry point for page printing. Only a trusted page in the foreground prints. */
    void print() {
        if (ctx.scanOnly()) return;
        ctx.activity.runOnUiThread(() -> {
            if (!ctx.trustedPage() || ctx.web == null) return;
            WebView view = ctx.web.view;
            PrintManager manager = (PrintManager) ctx.activity.getSystemService(Context.PRINT_SERVICE);
            if (manager == null) { ctx.notice("Printing is not available."); return; }
            String name = jobName(view.getTitle());
            manager.print(name, view.createPrintDocumentAdapter(name), new PrintAttributes.Builder().build());
        });
    }

    static String jobName(String title) {
        String name = DownloadPolicy.sanitizeName(title == null ? "" : title, null);
        return name.equals(DownloadPolicy.FALLBACK_NAME) ? "PassBook" : name;
    }
}
