package im.plrs.passbook.reader;

import android.content.Intent;
import android.os.SystemClock;
import android.util.Log;
import android.view.KeyEvent;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.LongSupplier;
import org.json.JSONObject;

/** Main-thread owner of one managed encounter. A terminal reply and physical release are separate. */
final class SharedSunHandler implements BridgeHandler {
    private static final String CAPTURE = SharedSunProtocol.CAPTURE;
    private static final long MAX_READER_MS = 60_000;
    private static final int MAX_OPERATIONS = 1024;

    private final ReaderContext ctx;
    private final SharedSunHost host;
    private final BooleanSupplier idle;
    private final Runnable suspend, resume;
    private final LongSupplier wall, elapsed;
    private final Set<String> frames = new HashSet<>();
    private final Set<String> operations = new HashSet<>();
    private Encounter active;
    private boolean destroyed;

    SharedSunHandler(ReaderContext ctx, SharedSunHost host, BooleanSupplier idle, Runnable suspend, Runnable resume) {
        this(ctx, host, idle, suspend, resume, System::currentTimeMillis, SystemClock::elapsedRealtime);
    }

    SharedSunHandler(ReaderContext ctx, SharedSunHost host, BooleanSupplier idle, Runnable suspend, Runnable resume,
                     LongSupplier wall, LongSupplier elapsed) {
        this.ctx = ctx;
        this.host = host;
        this.idle = idle;
        this.suspend = suspend;
        this.resume = resume;
        this.wall = wall;
        this.elapsed = elapsed;
        ctx.sharedCapture = () -> active != null;
    }

    @Override public Set<String> ops() { return Set.of(CAPTURE, SharedSunProtocol.CANCEL); }
    @Override public List<String> features() { return binding() == null ? List.of() : List.of(CAPTURE); }

    private SharedSunHost.Binding binding() {
        if (host == null || destroyed || !ctx.isReady() || ctx.version() != 2 || !ctx.feature(CAPTURE)
            || !ctx.foreground || ctx.configuring || ctx.scanOnly() || ctx.wipeOwed.getAsBoolean()
            || ctx.config == null || ctx.config.isLocal()) return null;
        try {
            SharedSunHost.Binding bound = host.current();
            if (bound == null || !bound.eligible() || !bound.origin().equals(ctx.config.origin())) return null;
            boolean allowed = bound.role() == SharedSunHost.Role.SCANNER
                ? ctx.page.openFor(bound.origin()) : ctx.page.holderFor(bound.origin(), bound.holderPassId());
            return allowed ? bound : null;
        } catch (RuntimeException unavailable) {
            Log.w("PassBook", "shared_capture.binding_unavailable");
            return null;
        }
    }

    private boolean authorized(SharedSunHost.Binding bound, SharedSunProtocol.Intent intent) {
        if (!bound.equals(binding()) || !bound.permits(intent)) return false;
        try {
            return host.authorized(bound, intent);
        } catch (RuntimeException unavailable) {
            Log.w("PassBook", "shared_capture.authorization_unavailable");
            return false;
        }
    }

    @Override public void handle(JSONObject message, BridgeEmitter reply) {
        SharedSunProtocol.Command command = SharedSunProtocol.parse(message);
        if (command == null || host == null) return;
        if (command.intent() == null) {
            if (active != null && active.command.id().equals(command.id())) active.cancel(true);
            return;
        }
        if (!ctx.feature(CAPTURE) || ctx.version() != 2 || !ctx.isReady()) return;
        if (frames.size() >= MAX_OPERATIONS || !frames.add(SharedSunProtocol.canonical(command.id()))) return;
        SharedSunHost.Binding bound = binding();
        long duration = command.intent().expiresAt() - wall.getAsLong();
        long limit = bound != null && bound.role() == SharedSunHost.Role.HOLDER ? 300_000 : 90_000;
        if (active != null || bound == null || duration <= 0 || duration > limit || !idle.getAsBoolean()
            || !authorized(bound, command.intent())
            || !operations.add(SharedSunProtocol.canonical(command.intent().operation()))) {
            reply.send(SharedSunProtocol.event(command.id(), null));
            return;
        }
        long timeout = Math.min(duration, MAX_READER_MS);
        Encounter read = new Encounter(command, bound, reply, elapsed.getAsLong() + timeout);
        active = read;
        try {
            suspend.run();
            ctx.handler.postDelayed(read.timeout, timeout);
            host.start(bound, command.intent(), read);
        } catch (RuntimeException failure) {
            Log.w("PassBook", "shared_capture.reader_unavailable");
            read.cancel(true);
        }
    }

    private final class Encounter implements SharedSunHost.Listener {
        final SharedSunProtocol.Command command;
        final SharedSunHost.Binding bound;
        final BridgeEmitter reply;
        final long deadline;
        final Runnable timeout = () -> cancel(true);
        boolean ended;

        Encounter(SharedSunProtocol.Command command, SharedSunHost.Binding bound, BridgeEmitter reply, long deadline) {
            this.command = command;
            this.bound = bound;
            this.reply = reply;
            this.deadline = deadline;
        }

        @Override public void sealed(JSONObject envelope) {
            JSONObject result = SharedSunProtocol.envelope(envelope, bound);
            ctx.handler.post(() -> {
                if (active != this || ended) return;
                if (result == null || elapsed.getAsLong() >= deadline || wall.getAsLong() >= command.intent().expiresAt()
                    || !authorized(bound, command.intent())) {
                    cancel(true);
                    return;
                }
                ended = true;
                ctx.handler.removeCallbacks(timeout);
                reply.send(SharedSunProtocol.event(command.id(), result));
            });
        }

        @Override public void failed() { ctx.handler.post(() -> cancel(true)); }

        @Override public void removed() {
            ctx.handler.post(() -> {
                if (active != this) return;
                cancel(true);
                active = null;
                if (!destroyed && ctx.foreground && !ctx.configuring) resume.run();
            });
        }

        void cancel(boolean notify) {
            if (active != this || ended) return;
            ended = true;
            ctx.handler.removeCallbacks(timeout);
            try {
                host.cancel(this);
            } catch (RuntimeException failure) {
                Log.w("PassBook", "shared_capture.cancel_failed");
            }
            if (notify && ctx.isReady() && ctx.version() == 2 && ctx.feature(CAPTURE))
                reply.send(SharedSunProtocol.event(command.id(), null));
        }
    }

    private void stop() { if (active != null) active.cancel(false); }

    @Override public boolean onKeyEvent(KeyEvent event) { return active != null; }
    @Override public void onHello() { stop(); }
    @Override public void onReset() { stop(); }
    @Override public void onPageStarted() { stop(); }
    @Override public void onPause() { stop(); }
    @Override public void onStop() { stop(); }
    @Override public void onNewIntent(Intent intent) { stop(); }
    @Override public void onWindowFocusChanged(boolean hasFocus) { if (!hasFocus) stop(); }
    @Override public void onRendererGone(boolean crashed) { stop(); }
    @Override public void onDestroy() { destroyed = true; stop(); }
}
