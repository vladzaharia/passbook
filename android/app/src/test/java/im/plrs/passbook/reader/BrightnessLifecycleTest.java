package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class BrightnessLifecycleTest {
    // Gate and lifecycle

    @Test public void aPageThatIsNotScanIsUnsupported() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.open = false;
        rig.send("{level:0.5}");
        assertTrue("no reply: the page times out and does not latch", rig.out.sent.isEmpty());
        rig.send("{level:'NaN'}");
        assertTrue(rig.out.sent.isEmpty());
        assertNull(rig.fake.pending);
    }

    @Test public void aTickRechecksTheProfileAndTheFrame() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.send("{level:0.9,rampMs:1000}");
        rig.fake.step(0);
        rig.allowed = false;
        rig.fake.step(40);
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
        BrightnessHandlerTest.Rig left = new BrightnessHandlerTest.Rig();
        left.send("{level:0.9,rampMs:1000}");
        left.fake.step(0);
        left.open = false;
        left.fake.step(40);
        assertEquals(BrightnessHandlerTest.NONE, left.fake.last(), 0f);
    }

    @Test public void aProfileThatRefusesBrightnessRestoresAfterAnOpLandedDuringARelease() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.send("{level:0.9}");
        rig.fake.step(0);
        rig.allowed = false;
        rig.ctx.profileApplied.run();
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        rig.allowed = true;
        rig.handler.onResume();
        assertEquals("nothing is reapplied for a refused profile", BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
    }

    private interface Cancel { void run(BrightnessHandler handler); }

    @Test public void everyCancelPointRestoresAndStopsTheRamp() throws Exception {
        List<Cancel> points = List.of(BridgeHandler::onReset, handler -> handler.onRendererGone(true), BridgeHandler::onPause,
            BridgeHandler::onDestroy, BrightnessHandler::restoreBrightness);
        for (int i = 0; i < points.size(); i++) {
            BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
            rig.send("{level:0.9,rampMs:2000}");
            rig.fake.step(0);
            int writes = rig.fake.writes.size();
            points.get(i).run(rig.handler);
            assertEquals("point " + i, BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
            assertNull("point " + i, rig.fake.pending);
            rig.fake.step(100);
            assertEquals("point " + i + " writes nothing after", writes + 1, rig.fake.writes.size());
        }
    }

    @Test public void resetRestoresWithoutALingeringRequest() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.send("{level:0.6}");
        rig.fake.step(0);
        rig.handler.onReset();
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        rig.handler.onResume();
        assertNull(rig.fake.pending);
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
    }

    @Test public void pauseSetsNoneAndResumeReappliesTheHeldLevel() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.send("{level:0.6,rampMs:1000}");
        rig.fake.step(0);
        rig.handler.onPause();
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        rig.handler.onResume();
        rig.fake.step(40);
        assertEquals(BrightnessHandler.windowLevel(0.6f), rig.fake.last(), 1e-6f);
    }

    @Test public void inTheBackgroundTheLevelIsKeptAndAnsweredOkThroughTheRouter() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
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
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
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
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        BridgeRouter router = new BridgeRouter(List.of(rig.handler), () -> rig.foreground, name -> { });
        router.dispatch(new JSONObject("{op:'brightness',id:'b1',level:0.05}"), rig.out);
        rig.fake.step(0);
        router.pageStarted();
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
        int writes = rig.fake.writes.size();
        router.resume();
        rig.fake.step(0);
        assertEquals("nothing reapplied for the new document", writes, rig.fake.writes.size());
    }

    @Test public void pauseWritesNothingWhenNoOverrideIsSet() {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.handler.onPause();
        assertTrue(rig.fake.writes.isEmpty());
    }

    @Test public void routerTeardownReachesTheHandler() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        BridgeRouter router = new BridgeRouter(List.of(rig.handler), () -> rig.foreground, name -> { });
        router.dispatch(new JSONObject("{op:'brightness',id:'b1',level:0.7,rampMs:2000}"), rig.out);
        rig.fake.step(0);
        router.reset();
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
    }

    @Test public void unreadableSystemLevelStartsAtTheTargetAndNullReleasesAtOnce() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.fake.system = -1f;
        rig.send("{level:0.8,rampMs:1000}");
        rig.fake.step(0);
        assertEquals(BrightnessHandler.windowLevel(0.8f), rig.fake.last(), 1e-6f);
        rig.send("{level:null,rampMs:1000}");
        assertEquals(BrightnessHandlerTest.NONE, rig.fake.last(), 0f);
        assertNull(rig.fake.pending);
    }

    @Test public void advertisedOnlyOnTrustedOrigin() {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        assertEquals(List.of("brightness"), rig.handler.features());
        rig.ctx.config = null;
        assertEquals(List.of(), rig.handler.features());
        rig.ctx.config = new ReaderConfig("https://example.com/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of(), rig.handler.features());
        assertEquals(java.util.Set.of("brightness"), rig.handler.ops());
    }

    @Test public void notAdvertisedWhenTheProfileDoesNotOwnTheBacklight() {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
        rig.allowed = false;
        assertEquals(List.of(), rig.handler.features());
    }

    @Test public void replyIsAShellResultThatEchoesTheOpId() throws Exception {
        BrightnessHandlerTest.Rig rig = new BrightnessHandlerTest.Rig();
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
