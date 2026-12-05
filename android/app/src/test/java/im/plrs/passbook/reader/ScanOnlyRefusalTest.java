package im.plrs.passbook.reader;

import static org.mockito.Mockito.*;

import android.app.Activity;
import android.os.Handler;
import org.junit.Test;

public class ScanOnlyRefusalTest {
    private static ReaderContext locked(ReaderContext.Ui ui) {
        ReaderContext ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), ui);
        ctx.webHooks.scanOnly = true;
        return ctx;
    }

    @Test public void printIsRefusedUnderScanOnly() {
        ReaderContext ctx = locked(mock(ReaderContext.Ui.class));
        new PrintHandler(ctx).print();
        verifyNoInteractions(ctx.activity);
    }

    @Test public void downloadsAreRefusedUnderScanOnly() {
        ReaderContext.Ui ui = mock(ReaderContext.Ui.class);
        ReaderContext ctx = locked(ui);
        new DownloadHandler(ctx).onDownload("https://passbook.mobile/x.pdf", "ua", "attachment", "application/pdf", 10);
        verify(ui).notice("That download was blocked.");
        verifyNoInteractions(ctx.activity);
    }
}
