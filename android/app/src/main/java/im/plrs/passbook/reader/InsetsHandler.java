package im.plrs.passbook.reader;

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
            target.setPadding(0, 0, 0, ime.bottom);
            if (ime.bottom <= 0) return windowInsets;
            // The WebView now ends at the keyboard, so it has no navigation bar below it to keep clear of.
            Insets below = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            return new WindowInsetsCompat.Builder(windowInsets).setInsets(WindowInsetsCompat.Type.systemBars(),
                Insets.of(below.left, below.top, below.right, 0)).build();
        });
    }

    private void emit() {
        if (last == null || last.equals(sent) || !ctx.isReady()) return;
        if (ctx.send(last.event(ctx.version()))) sent = last;
    }

    @Override public void onHello() {
        sent = null;
        // ready is sent after every onHello: the first event follows it, and the layout is redone for the page's mode.
        ctx.handler.post(() -> { if (root != null) ViewCompat.requestApplyInsets(root); emit(); });
    }

    @Override public void onReset() { sent = null; }
}
