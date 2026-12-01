package im.plrs.passbook.reader;

import android.os.SystemClock;
import android.view.View;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.util.List;

/**
 * Edge-to-edge insets. A page that lists {@code insets} in hello gets an {@code insets} event after {@code ready} and
 * on every change, and the WebView is never resized for the keyboard. Any other page keeps the old behaviour: the
 * WebView is lifted above the keyboard.
 */
final class InsetsHandler implements BridgeHandler {
    private final ReaderContext ctx;
    private View root;
    private InsetsSnapshot last;
    private InsetsSnapshot sent;
    private long lastSentAt = -1;
    private boolean pending;
    private final Runnable flush = () -> { pending = false; flushNow(); };

    InsetsHandler(ReaderContext ctx) { this.ctx = ctx; }

    @Override public List<String> features() { return List.of("insets"); }

    /** Listens on the window content; call once the view is attached to the activity. */
    void attach(View view) {
        root = view;
        ViewCompat.setOnApplyWindowInsetsListener(view, (target, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            float density = ctx.activity.getResources().getDisplayMetrics().density;
            last = InsetsSnapshot.of(bars.top, bars.right, bars.bottom, bars.left, ime.bottom, density);
            if (ctx.feature("insets")) {
                target.setPadding(0, 0, 0, 0);
                emit();
                return windowInsets;
            }
            // The page does not take the event: pad natively for bars and cutout, and lift above the keyboard.
            int[] pad = InsetsPlan.fallbackPadding(bars.left, bars.top, bars.right, bars.bottom, ime.bottom);
            target.setPadding(pad[0], pad[1], pad[2], pad[3]);
            return WindowInsetsCompat.CONSUMED;
        });
    }

    private void emit() {
        if (!ctx.feature("insets")) return;
        if (last == null || last.equals(sent) || !ctx.isReady()) return;
        long wait = InsetsPlan.delayMs(SystemClock.elapsedRealtime(), lastSentAt);
        if (wait > 0) {
            if (!pending) { pending = true; ctx.handler.postDelayed(flush, wait); }
            return;
        }
        flushNow();
    }

    private void flushNow() {
        if (!ctx.feature("insets")) return;
        if (last == null || last.equals(sent) || !ctx.isReady()) return;
        if (ctx.send(last.event(ctx.version()))) { sent = last; lastSentAt = SystemClock.elapsedRealtime(); }
    }

    /** A density change (display size, font scale) moves the CSS px values without a window inset change. */
    @Override public void onConfigurationChanged(android.content.res.Configuration next) {
        if (root != null) ViewCompat.requestApplyInsets(root);
    }

    @Override public void onHello() {
        sent = null; lastSentAt = -1;
        // ready is sent after every onHello: the first event follows it, and the layout is redone for the page's mode.
        ctx.handler.post(() -> { if (root != null) ViewCompat.requestApplyInsets(root); emit(); });
    }

    @Override public void onReset() { sent = null; lastSentAt = -1; }
}
