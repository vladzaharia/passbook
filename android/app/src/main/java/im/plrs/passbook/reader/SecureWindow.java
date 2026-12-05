package im.plrs.passbook.reader;

import android.app.Activity;
import android.os.Build;
import android.view.Window;
import android.view.WindowManager;

/** Blocks screenshots, screen recording and recents thumbnails in release builds; debug builds stay capturable. */
final class SecureWindow {
    private SecureWindow() {}

    static void protect(Window window) {
        if (!BuildConfig.DEBUG) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    static void protect(Activity activity) {
        if (BuildConfig.DEBUG) return;
        protect(activity.getWindow());
        if (Build.VERSION.SDK_INT >= 33) activity.setRecentsScreenshotEnabled(false);
    }
}
