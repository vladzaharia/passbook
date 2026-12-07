package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class BrightnessHandlerTest {
    private static final String O = "https://passbook.mobile";
    private static final float NONE = BrightnessHandler.NONE;

    private static final class Fake implements BrightnessHandler.Platform {
        final List<Float> writes = new ArrayList<>();
        float system = 0.5f;
        boolean off;
        long now = 1000;
        Runnable pending;
        @Override public void window(float value) { writes.add(value); }
        @Override public float system() { return system; }
        @Override public boolean animationsOff() { return off; }
        @Override public long now() { return now; }
        @Override public void frame(Runnable next) { pending = next; }
        @Override public void cancelFrame() { pending = null; }
        /** One display frame later. */
        void step(long ms) { now += ms; Runnable next = pending; pending = null; if (next != null) next.run(); }
        float last() { return writes.get(writes.size() - 1); }
    }

    private static final class Capture implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return 2; }
        @Override public boolean feature(String name) { return false; }
        @Override public boolean isReady() { return true; }
    }

    private static final class Rig {
        final Fake fake = new Fake();
        final Capture out = new Capture();
        final ReaderContext ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), mock(ReaderContext.Ui.class));
        boolean allowed = true, open = true, foreground = true;
        final BrightnessHandler handler;
        Rig() {
            ctx.config = new ReaderConfig(O + "/scan", List.of("pass.im.plrs.wallet"), "", "");
            handler = new BrightnessHandler(ctx, fake, () -> allowed, () -> open, () -> foreground, "");
        }
        void send(String json) throws Exception { handler.handle(new JSONObject(json).put("op", "brightness").put("id", "b1"), out); }
        String code() throws Exception { return out.sent.get(out.sent.size() - 1).optString("code", null); }
        boolean ok() throws Exception { return out.sent.get(out.sent.size() - 1).getBoolean("ok"); }
    }

    // L2 vectors: the same reject and clamp as the iOS shell.

    @Test public void vectorsParseLikeTheContract() throws Exception {
        assertEquals(new BrightnessHandler.Request(0.35f, 1200), BrightnessHandler.parse(new JSONObject("{level:0.35,rampMs:1200}")));
        assertEquals(new BrightnessHandler.Request(null, 0), BrightnessHandler.parse(new JSONObject("{level:null}")));
        assertEquals(new BrightnessHandler.Request(null, 600), BrightnessHandler.parse(new JSONObject("{level:null,rampMs:600}")));
        assertEquals(new BrightnessHandler.Request(1f, 0), BrightnessHandler.parse(new JSONObject("{level:1}")));
        for (String bad : List.of("{level:'NaN'}", "{level:'0.5'}", "{level:true}", "{level:0.5,rampMs:1.5}", "{level:0.5,rampMs:'9'}",
            "{level:0.5,rampMs:null}", "{level:1,mode:'x'}", "{}", "{rampMs:5}", "{level:[0.5]}", "{level:{}}")) {
            assertNull(bad, BrightnessHandler.parse(new JSONObject(bad)));
        }
    }

    @Test public void clampsLevelAndRamp() throws Exception {
        assertEquals(0.05f, BrightnessHandler.parse(new JSONObject("{level:0.01}")).level(), 0f);
        assertEquals(0.05f, BrightnessHandler.parse(new JSONObject("{level:-3}")).level(), 0f);
        assertEquals(1f, BrightnessHandler.parse(new JSONObject("{level:7}")).level(), 0f);
        assertEquals(5000, BrightnessHandler.parse(new JSONObject("{level:1,rampMs:9000}")).rampMs());
        assertEquals(0, BrightnessHandler.parse(new JSONObject("{level:1,rampMs:-5}")).rampMs());
        assertEquals(600, BrightnessHandler.parse(new JSONObject("{level:1,rampMs:600.0}")).rampMs());
    }

    @Test public void invalidOpAnswersUnsupportedAndNeverWrites() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:'NaN'}");
        assertEquals("UNSUPPORTED", rig.code());
        assertFalse(rig.ok());
        assertNull(rig.fake.pending);
        assertTrue(rig.fake.writes.isEmpty());
    }

    @Test public void opWithoutAValidIdIsDropped() throws Exception {
        Rig rig = new Rig();
        rig.handler.handle(new JSONObject("{op:'brightness',level:0.5}"), rig.out);
        assertTrue(rig.out.sent.isEmpty());
    }

    // The curve and the floor.

    @Test public void curveAndFloor() {
        assertEquals(0.05f, BrightnessHandler.windowLevel(0.05f), 0f);
        assertEquals(1f, BrightnessHandler.windowLevel(1f), 0f);
        assertEquals((float) Math.pow(0.5, 2.2), BrightnessHandler.windowLevel(0.5f), 1e-6f);
        assertTrue(BrightnessHandler.windowLevel(0.05f) >= 0.05f);
        assertEquals(0.5f, BrightnessHandler.pageLevel((float) Math.pow(0.5, 2.2)), 1e-5f);
    }

    @Test public void levelAtTheFloorWritesAtLeastTheFloor() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.05}");
        rig.fake.step(0);
        assertEquals(1, rig.fake.writes.size());
        assertTrue(rig.fake.last() >= 0.05f);
    }

    // Ramp.

    @Test public void rampsLinearlyInPageScaleAtThirtyHertzAtMost() throws Exception {
        Rig rig = new Rig();
        rig.fake.system = (float) Math.pow(0.2, 2.2);
        rig.send("{level:1,rampMs:1000}");
        assertTrue(rig.ok());
        assertTrue("nothing is written before a frame", rig.fake.writes.isEmpty());
        for (int frame = 0; frame < 80; frame++) rig.fake.step(16);
        assertEquals(1f, rig.fake.last(), 0f);
        // 1 s at 16 ms frames: a write every 2 frames (34 ms gate), so at most 30 writes a second plus the first.
        assertTrue("writes: " + rig.fake.writes.size(), rig.fake.writes.size() <= 32);
        for (int i = 1; i < rig.fake.writes.size(); i++) assertTrue(rig.fake.writes.get(i) >= rig.fake.writes.get(i - 1));
        // The middle of the ramp is the middle in page scale, then mapped: 0.6 ** 2.2.
        Rig mid = new Rig();
        mid.fake.system = (float) Math.pow(0.2, 2.2);
        mid.send("{level:1,rampMs:1000}");
        mid.fake.step(0);
        mid.fake.step(500);
        assertEquals((float) Math.pow(0.6, 2.2), mid.fake.last(), 0.01f);
    }

    @Test public void latestOpWinsAndOpsInOneFrameCoalesce() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.9}");
        rig.send("{level:0.3}");
        rig.send("{level:0.6}");
        rig.fake.step(0);
        assertEquals(1, rig.fake.writes.size());
        assertEquals(BrightnessHandler.windowLevel(0.6f), rig.fake.last(), 1e-6f);
    }

    @Test public void aNewOpRampsFromWhereTheLastOneWas() throws Exception {
        Rig rig = new Rig();
        rig.fake.system = (float) Math.pow(0.2, 2.2);
        rig.send("{level:1,rampMs:1000}");
        rig.fake.step(0);
        rig.fake.step(500);
        float before = rig.fake.last();
        rig.send("{level:0.2,rampMs:1000}");
        rig.fake.step(40);
        assertTrue(rig.fake.last() <= before + 1e-6f);
        assertTrue(rig.fake.last() > BrightnessHandler.windowLevel(0.2f));
    }

    @Test public void animationsOffAppliesAtOnce() throws Exception {
        Rig rig = new Rig();
        rig.fake.off = true;
        rig.send("{level:0.8,rampMs:4000}");
        rig.fake.step(0);
        assertEquals(BrightnessHandler.windowLevel(0.8f), rig.fake.last(), 1e-6f);
        assertNull(rig.fake.pending);
    }

    // null

    @Test public void nullWithNothingCapturedDoesNothing() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:null,rampMs:600}");
        assertTrue(rig.ok());
        assertTrue(rig.fake.writes.isEmpty());
        assertNull(rig.fake.pending);
    }

    @Test public void nullRampsToTheSystemLevelThenSetsNone() throws Exception {
        Rig rig = new Rig();
        rig.fake.system = (float) Math.pow(0.4, 2.2);
        rig.send("{level:1}");
        rig.fake.step(0);
        rig.send("{level:null,rampMs:300}");
        for (int frame = 0; frame < 40 && rig.fake.last() != NONE; frame++) rig.fake.step(16);
        assertEquals(NONE, rig.fake.last(), 0f);
        float beforeNone = rig.fake.writes.get(rig.fake.writes.size() - 2);
        assertEquals(rig.fake.system, beforeNone, 1e-3f);
        int count = rig.fake.writes.size();
        rig.fake.step(100);
        assertEquals("stops overriding", count, rig.fake.writes.size());
    }

    @Test public void nullAtOnceSetsNone() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.7}");
        rig.fake.step(0);
        rig.send("{level:null}");
        assertEquals(NONE, rig.fake.last(), 0f);
    }

    // Gate and lifecycle

    @Test public void aPageThatIsNotScanIsUnsupported() throws Exception {
        Rig rig = new Rig();
        rig.open = false;
        rig.send("{level:0.5}");
        assertTrue("no reply: the page times out and does not latch", rig.out.sent.isEmpty());
        rig.send("{level:'NaN'}");
        assertTrue(rig.out.sent.isEmpty());
        assertNull(rig.fake.pending);
    }

    @Test public void aTickRechecksTheProfileAndTheFrame() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.9,rampMs:1000}");
        rig.fake.step(0);
        rig.allowed = false;
        rig.fake.step(40);
        assertEquals(NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
        Rig left = new Rig();
        left.send("{level:0.9,rampMs:1000}");
        left.fake.step(0);
        left.open = false;
        left.fake.step(40);
        assertEquals(NONE, left.fake.last(), 0f);
    }

    @Test public void aProfileThatRefusesBrightnessRestoresAfterAnOpLandedDuringARelease() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.9}");
        rig.fake.step(0);
        rig.allowed = false;
        rig.ctx.profileApplied.run();
        assertEquals(NONE, rig.fake.last(), 0f);
        rig.allowed = true;
        rig.handler.onResume();
        assertEquals("nothing is reapplied for a refused profile", NONE, rig.fake.last(), 0f);
    }

    private interface Cancel { void run(BrightnessHandler handler); }

    @Test public void everyCancelPointRestoresAndStopsTheRamp() throws Exception {
        List<Cancel> points = List.of(BridgeHandler::onReset, handler -> handler.onRendererGone(true), BridgeHandler::onPause,
            BridgeHandler::onDestroy, BrightnessHandler::restoreBrightness);
        for (int i = 0; i < points.size(); i++) {
            Rig rig = new Rig();
            rig.send("{level:0.9,rampMs:2000}");
            rig.fake.step(0);
            int writes = rig.fake.writes.size();
            points.get(i).run(rig.handler);
            assertEquals("point " + i, NONE, rig.fake.last(), 0f);
            assertNull("point " + i, rig.fake.pending);
            rig.fake.step(100);
            assertEquals("point " + i + " writes nothing after", writes + 1, rig.fake.writes.size());
        }
    }

    @Test public void resetRestoresWithoutALingeringRequest() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.6}");
        rig.fake.step(0);
        rig.handler.onReset();
        assertEquals(NONE, rig.fake.last(), 0f);
        rig.handler.onResume();
        assertNull(rig.fake.pending);
        assertEquals(NONE, rig.fake.last(), 0f);
    }

    @Test public void pauseSetsNoneAndResumeReappliesTheHeldLevel() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.6,rampMs:1000}");
        rig.fake.step(0);
        rig.handler.onPause();
        assertEquals(NONE, rig.fake.last(), 0f);
        rig.handler.onResume();
        rig.fake.step(40);
        assertEquals(BrightnessHandler.windowLevel(0.6f), rig.fake.last(), 1e-6f);
    }

    @Test public void inTheBackgroundTheLevelIsKeptAndAnsweredOkThroughTheRouter() throws Exception {
        Rig rig = new Rig();
        rig.foreground = false;
        BridgeRouter router = new BridgeRouter(List.of(rig.handler), () -> rig.foreground, name -> { });
        router.dispatch(new JSONObject("{op:'brightness',id:'b1',level:0.4}"), rig.out);
        assertTrue(rig.ok());
        assertEquals("b1", rig.out.sent.get(0).getString("id"));
        assertTrue(rig.fake.writes.isEmpty());
        // every other op stays dropped while inactive
        router.dispatch(new JSONObject("{op:'other',id:'x1'}"), rig.out);
        assertEquals(1, rig.out.sent.size());
        rig.foreground = true;
        router.resume();
        rig.fake.step(0);
        assertEquals(BrightnessHandler.windowLevel(0.4f), rig.fake.last(), 1e-6f);
    }

    @Test public void aLevelSentWhilePausedReplacesTheOneBeforeIt() throws Exception {
        Rig rig = new Rig();
        BridgeRouter router = new BridgeRouter(List.of(rig.handler), () -> rig.foreground, name -> { });
        router.dispatch(new JSONObject("{op:'brightness',id:'b1',level:0.9}"), rig.out);
        rig.fake.step(0);
        rig.foreground = false;
        router.pause();
        router.dispatch(new JSONObject("{op:'brightness',id:'b2',level:0.1}"), rig.out);
        rig.foreground = true;
        router.resume();
        rig.fake.step(0);
        assertEquals(BrightnessHandler.windowLevel(0.1f), rig.fake.last(), 1e-6f);
    }

    @Test public void pageStartRestoresAndForgetsTheLevel() throws Exception {
        Rig rig = new Rig();
        BridgeRouter router = new BridgeRouter(List.of(rig.handler), () -> rig.foreground, name -> { });
        router.dispatch(new JSONObject("{op:'brightness',id:'b1',level:0.05}"), rig.out);
        rig.fake.step(0);
        router.pageStarted();
        assertEquals(NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
        int writes = rig.fake.writes.size();
        router.resume();
        rig.fake.step(0);
        assertEquals("nothing reapplied for the new document", writes, rig.fake.writes.size());
    }

    @Test public void pauseWritesNothingWhenNoOverrideIsSet() {
        Rig rig = new Rig();
        rig.handler.onPause();
        assertTrue(rig.fake.writes.isEmpty());
    }

    @Test public void routerTeardownReachesTheHandler() throws Exception {
        Rig rig = new Rig();
        BridgeRouter router = new BridgeRouter(List.of(rig.handler), () -> rig.foreground, name -> { });
        router.dispatch(new JSONObject("{op:'brightness',id:'b1',level:0.7,rampMs:2000}"), rig.out);
        rig.fake.step(0);
        router.reset();
        assertEquals(NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
    }

    @Test public void unreadableSystemLevelStartsAtTheTargetAndNullReleasesAtOnce() throws Exception {
        Rig rig = new Rig();
        rig.fake.system = -1f;
        rig.send("{level:0.8,rampMs:1000}");
        rig.fake.step(0);
        assertEquals(BrightnessHandler.windowLevel(0.8f), rig.fake.last(), 1e-6f);
        rig.send("{level:null,rampMs:1000}");
        assertEquals(NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
    }

    @Test public void advertisedOnlyOnTrustedOrigin() {
        Rig rig = new Rig();
        assertEquals(List.of("brightness"), rig.handler.features());
        rig.ctx.config = null;
        assertEquals(List.of(), rig.handler.features());
        rig.ctx.config = new ReaderConfig("https://example.com/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of(), rig.handler.features());
        assertEquals(java.util.Set.of("brightness"), rig.handler.ops());
    }

    @Test public void notAdvertisedWhenTheProfileDoesNotOwnTheBacklight() {
        Rig rig = new Rig();
        rig.allowed = false;
        assertEquals(List.of(), rig.handler.features());
    }

    @Test public void replyIsAShellResultThatEchoesTheOpId() throws Exception {
        Rig rig = new Rig();
        rig.send("{level:0.5}");
        JSONObject ok = rig.out.sent.get(0);
        assertEquals("shellResult", ok.getString("event"));
        assertEquals("b1", ok.getString("id"));
        assertTrue(ok.getBoolean("ok"));
        assertFalse(ok.has("code"));
        rig.handler.handle(new JSONObject("{op:'brightness',id:'zz9',level:'NaN'}"), rig.out);
        JSONObject refused = rig.out.sent.get(1);
        assertEquals("shellResult", refused.getString("event"));
        assertEquals("zz9", refused.getString("id"));
        assertFalse(refused.getBoolean("ok"));
        assertEquals("UNSUPPORTED", refused.getString("code"));
    }
}
