package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.when;

import android.app.Activity;
import android.os.Handler;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class TagSessionHandlerTest {
    @Test public void apduAfterDestroyGetsOneRefusedReply() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        TagSessionHandler tags = new TagSessionHandler(ctx, mock(NfcController.class));
        tags.onDestroy();
        JSONObject apdu = new JSONObject().put("op", "apdu").put("id", "a1").put("session", "s1").put("apdus", new JSONArray().put("00A4040000"));
        tags.handle(apdu, ctx);
        assertEquals(1, sent.size());
        assertEquals("apdu", sent.get(0).getString("event"));
        assertEquals("APDU_REFUSED", sent.get(0).getString("refused"));
        assertEquals(0, sent.get(0).getJSONArray("responses").length());
    }

    @Test public void oneWindowedArmAcrossBuiltInAndUsb() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        NfcController nfc = mock(NfcController.class);
        when(nfc.available()).thenReturn(true);
        when(nfc.hold(any())).thenReturn(true);
        TagSessionHandler tags = new TagSessionHandler(ctx, nfc);
        boolean[] usbWindow = {true};
        ctx.windowSource("usb", () -> usbWindow[0]);
        long expires = System.currentTimeMillis() + 60_000;
        JSONObject program = new JSONObject().put("op", "tagSession").put("id", "t1").put("intent", "program").put("hold", "h").put("expiresAt", expires).put("timeoutMs", 30_000);
        ctx.page.pageStarted("https://passbook.mobile/scan");
        tags.handle(program, ctx);
        assertEquals("tagLost", sent.get(0).getString("event"));
        verify(nfc, never()).hold(any());
        assertFalse("a refused session holds nothing", ctx.windowBusy("usb"));
        usbWindow[0] = false;
        tags.handle(program, ctx);
        assertTrue("the built-in session now holds the window", ctx.windowBusy("usb"));
        assertFalse(ctx.windowBusy("tag"));
        tags.onDestroy();
    }

    @Test public void windowedSessionOutsideScanPageIsRefused() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        NfcController nfc = mock(NfcController.class);
        when(nfc.available()).thenReturn(true);
        when(nfc.hold(any())).thenReturn(true);
        TagSessionHandler tags = new TagSessionHandler(ctx, nfc);
        long expires = System.currentTimeMillis() + 60_000;
        JSONObject write = new JSONObject().put("op", "tagSession").put("id", "t1").put("intent", "write").put("hold", "h").put("expiresAt", expires).put("timeoutMs", 30_000);
        ctx.page.pageStarted("https://passbook.mobile/admin");
        tags.handle(write, ctx);
        assertEquals(1, sent.size());
        assertEquals("tagLost", sent.get(0).getString("event"));
    }

    @Test public void pauseSendsTagLostForAnOpenSession() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        NfcController nfc = mock(NfcController.class);
        when(nfc.available()).thenReturn(true);
        when(nfc.hold(any())).thenReturn(true);
        TagSessionHandler tags = new TagSessionHandler(ctx, nfc);
        tags.handle(new JSONObject().put("op", "tagSession").put("id", "t1").put("timeoutMs", 30_000), ctx);
        assertEquals(0, sent.size());
        tags.onPause();
        assertEquals(1, sent.size());
        assertEquals("tagLost", sent.get(0).getString("event"));
        assertEquals("t1", sent.get(0).getString("session"));
        tags.onPause();
        assertEquals(1, sent.size());
        tags.onDestroy();
    }

    @Test public void holdUpgradeOfAnUnknownSessionAnswersTagHoldFailed() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        NfcController nfc = mock(NfcController.class);
        when(nfc.available()).thenReturn(true);
        when(nfc.hold(any())).thenReturn(true);
        TagSessionHandler tags = new TagSessionHandler(ctx, nfc);
        JSONObject up = new JSONObject().put("op", "tagSessionHold").put("id", "u1").put("session", "nope").put("intent", "write")
            .put("hold", "01890000-0000-7000-8000-000000000001").put("expiresAt", System.currentTimeMillis() + 60_000);
        tags.handle(up, ctx);
        assertEquals(1, sent.size());
        assertEquals("tagHoldFailed", sent.get(0).getString("event"));
        assertEquals("SESSION_NOT_READ", sent.get(0).getString("code"));
        tags.onDestroy();
    }

    @Test public void refusedHoldTellsThePage() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        NfcController nfc = mock(NfcController.class);
        when(nfc.available()).thenReturn(true);
        when(nfc.hold(any())).thenReturn(false);
        TagSessionHandler tags = new TagSessionHandler(ctx, nfc);
        tags.handle(new JSONObject().put("op", "tagSession").put("id", "t1").put("timeoutMs", 5_000), ctx);
        JSONObject lost = sent.stream().filter(m -> m.optString("event").equals("tagLost")).findFirst().orElse(null);
        assertTrue("page is told the session ended", lost != null);
        assertEquals("t1", lost.getString("session"));
        assertTrue("no tagHoldFailed code outside the contract",
            sent.stream().noneMatch(m -> m.optString("event").equals("tagHoldFailed")));
        tags.onDestroy();
    }
}
