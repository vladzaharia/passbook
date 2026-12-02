package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import org.junit.Test;

public final class AndroidSignInTest {
    @Test public void theBindingCookieIsHostOnlyShortLivedAndScriptInvisible() {
        String cookie = AndroidSignIn.bindingCookie("abc");
        assertEquals("__Host-wallet_native=abc; Secure; Path=/; HttpOnly; SameSite=Lax; Max-Age=600", cookie);
        assertFalse(cookie.contains("Domain"));
        assertTrue(AndroidSignIn.BINDING_MAX_AGE <= 600);
    }

    @Test public void anExchangeWithoutAWebViewReportsItDidNotStart() {
        ReaderContext ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), new ReaderContext.Ui() {
            @Override public void notice(String text) { }
            @Override public void noticeColor(int color) { }
            @Override public void scanLabel(String text) { }
        });
        assertFalse(new AndroidSignIn(ctx).exchange("https://passbook.mobile", "code=a&verifier=b"));
    }
}
