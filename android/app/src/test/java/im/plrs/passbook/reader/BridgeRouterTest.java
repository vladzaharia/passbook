package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;
import org.junit.Test;

public final class BridgeRouterTest {
    /** Records what it was given; claims the ops it is built with. */
    private static class Recorder implements BridgeHandler {
        final Set<String> claimed;
        final List<String> features;
        final List<String> seen = new ArrayList<>();
        int hellos;
        Recorder(Set<String> claimed, List<String> features) { this.claimed = claimed; this.features = features; }
        @Override public Set<String> ops() { return claimed; }
        @Override public List<String> features() { return features; }
        @Override public void handle(JSONObject message, BridgeEmitter reply) { seen.add(message.optString("op")); }
        @Override public void onHello() { hellos++; }
    }

    private static final class Capture implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return 2; }
        @Override public boolean feature(String name) { return name.equals("scanAck"); }
        @Override public boolean isReady() { return true; }
    }

    private static JSONObject op(String name) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "op", name);
        return json;
    }

    @Test public void claimedOpReachesItsHandlerOnly() {
        Recorder scan = new Recorder(Set.of("start"), List.of());
        Recorder other = new Recorder(Set.of("stop"), List.of());
        BridgeRouter router = new BridgeRouter(List.of(scan, other), () -> true, name -> { });
        router.dispatch(op("start"), new Capture());
        assertEquals(List.of("start"), scan.seen);
        assertTrue(other.seen.isEmpty());
    }

    @Test(expected = IllegalStateException.class)
    public void twoHandlersClaimingOneOpFailInDebug() {
        new BridgeRouter(List.of(new Recorder(Set.of("start"), List.of()), new Recorder(Set.of("start"), List.of())),
            () -> true, name -> { });
    }

    @Test public void fallbackMayShareOpsAndLosesToTheEarlierHandler() {
        Recorder first = new Recorder(Set.of("customerStatus"), List.of());
        Recorder fallback = new Recorder(Set.of("customerStatus"), List.of()) {
            @Override public boolean fallback() { return true; }
        };
        new BridgeRouter(List.of(first, fallback), () -> true, name -> { }).dispatch(op("customerStatus"), new Capture());
        assertEquals(1, first.seen.size());
        assertTrue(fallback.seen.isEmpty());
    }

    @Test public void aThrowingHandlerDoesNotSkipTheRestOfAFanOut() {
        List<String> calls = new ArrayList<>();
        BridgeHandler boom = new BridgeHandler() {
            @Override public void onPause() { throw new IllegalStateException("boom"); }
            @Override public void onHello() { throw new IllegalStateException("boom"); }
            @Override public boolean onBackPressed() { throw new IllegalStateException("boom"); }
        };
        BridgeHandler after = new BridgeHandler() {
            @Override public void onPause() { calls.add("pause"); }
            @Override public void onHello() { calls.add("hello"); }
            @Override public boolean onBackPressed() { calls.add("back"); return true; }
        };
        BridgeRouter router = new BridgeRouter(List.of(boom, after), () -> true, name -> { });
        router.pause();
        router.dispatch(op("hello"), new Capture());
        assertTrue(router.backPressed());
        assertEquals(List.of("pause", "hello", "back"), calls);
    }

    @Test public void booleanHooksStopAtTheFirstHandlerThatHandlesIt() {
        List<String> calls = new ArrayList<>();
        BridgeHandler no = new BridgeHandler() {
            @Override public boolean onKeyEvent(android.view.KeyEvent event) { calls.add("no"); return false; }
        };
        BridgeHandler yes = new BridgeHandler() {
            @Override public boolean onKeyEvent(android.view.KeyEvent event) { calls.add("yes"); return true; }
        };
        BridgeHandler never = new BridgeHandler() {
            @Override public boolean onKeyEvent(android.view.KeyEvent event) { calls.add("never"); return true; }
        };
        assertTrue(new BridgeRouter(List.of(no, yes, never), () -> true, name -> { }).keyEvent(null));
        assertEquals(List.of("no", "yes"), calls);
        assertFalse(new BridgeRouter(List.of(no), () -> true, name -> { }).backPressed());
    }

    @Test public void unclaimedOpIsReported() {
        List<String> reported = new ArrayList<>();
        new BridgeRouter(List.of(new Recorder(Set.of("start"), List.of())), () -> true, reported::add)
            .dispatch(op("mystery"), new Capture());
        assertEquals(List.of("mystery"), reported);
    }

    @Test public void inactiveRouterDropsEverythingButHello() {
        Recorder handler = new Recorder(Set.of("start", "hello"), List.of());
        List<String> reported = new ArrayList<>();
        BridgeRouter router = new BridgeRouter(List.of(handler), () -> false, reported::add);
        router.dispatch(op("start"), new Capture());
        assertTrue(handler.seen.isEmpty());
        assertTrue(reported.isEmpty());
        router.dispatch(op("hello"), new Capture());
        assertEquals(List.of("hello"), handler.seen);
    }

    @Test public void helloNotifiesEveryHandler() {
        Recorder one = new Recorder(Set.of("hello"), List.of());
        Recorder two = new Recorder(Set.of(), List.of());
        new BridgeRouter(List.of(one, two), () -> true, name -> { }).dispatch(op("hello"), new Capture());
        assertEquals(1, one.hellos);
        assertEquals(1, two.hellos);
    }

    @Test public void featuresKeepHandlerOrderWithoutDuplicates() {
        BridgeRouter router = new BridgeRouter(List.of(
            new Recorder(Set.of(), List.of("scanAck", "scanSettle")),
            new Recorder(Set.of(), List.of("scanAck", "tags"))), () -> true, name -> { });
        assertEquals(List.of("scanAck", "scanSettle", "tags"), router.features());
    }

    @Test public void handlerReceivesTheEmitterItWasGiven() {
        Capture capture = new Capture();
        BridgeHandler echo = new BridgeHandler() {
            @Override public Set<String> ops() { return Set.of("ping"); }
            @Override public void handle(JSONObject message, BridgeEmitter reply) { reply.send(message); }
        };
        new BridgeRouter(List.of(echo), () -> true, name -> { }).dispatch(op("ping"), capture);
        assertEquals(1, capture.sent.size());
        assertEquals("ping", capture.sent.get(0).optString("op"));
    }

    @Test public void contextForwardsToWhateverEmitterIsSet() {
        ReaderContext ctx = new ReaderContext(null, null, null);
        assertFalse(ctx.send(op("x")));
        assertFalse(ctx.isReady());
        Capture capture = new Capture();
        ctx.out = capture;
        assertTrue(ctx.send(op("x")));
        assertEquals(2, ctx.version());
        assertTrue(ctx.feature("scanAck"));
        assertEquals(1, capture.sent.size());
    }

    @Test public void stubsAdvertiseAndClaimNothing() {
        ReaderContext ctx = new ReaderContext(null, null, null);
        List<BridgeHandler> stubs = List.of(new SignInHandler(ctx), new LinkRouter(ctx), new ShellHandler(ctx),
            new LayoutReporter(ctx), new CustomerDisplayHandler(ctx), new TagSessionHandler(ctx),
            new TagWriteHandler(ctx), new WebChromeHandler(ctx), new DownloadHandler(ctx),
            new DiagnosticsHandler(ctx), new LockTaskHandler(ctx), new ScanEngineHandler(ctx));
        for (BridgeHandler stub : stubs) {
            assertTrue(stub.getClass().getSimpleName(), stub.features().isEmpty());
            assertTrue(stub.getClass().getSimpleName(), stub.ops().isEmpty());
        }
    }

    @Test public void advertisedFeaturesStayScanAckAndScanSettle() {
        assertEquals(List.of("scanAck", "scanSettle"), ScanHandler.FEATURES);
        assertEquals(2, MainActivity.features().length());
    }

    @Test public void routerFlagCapturedByLambdaTracksState() {
        AtomicBoolean foreground = new AtomicBoolean(false);
        Recorder handler = new Recorder(Set.of("start"), List.of());
        BridgeRouter router = new BridgeRouter(List.of(handler), foreground::get, name -> { });
        router.dispatch(op("start"), new Capture());
        foreground.set(true);
        router.dispatch(op("start"), new Capture());
        assertEquals(1, handler.seen.size());
    }
}
