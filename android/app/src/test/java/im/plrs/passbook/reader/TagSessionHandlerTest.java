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
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.Type2Capture;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class TagSessionHandlerTest {
    @Test public void sessionReadIncludesOnlyNegotiatedCompleteRecordBytes() throws Exception {
        Handler handler = mock(Handler.class);
        when(handler.post(any())).thenAnswer(call -> { ((Runnable) call.getArgument(0)).run(); return true; });
        ReaderContext ctx = new ReaderContext(mock(Activity.class), handler, mock(ReaderContext.Ui.class));
        List<JSONObject> sent = new ArrayList<>();
        boolean[] negotiated = {false};
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return name.equals("tagReadRecord") && negotiated[0]; }
            @Override public boolean isReady() { return true; }
        };
        TagSessionHandler tags = new TagSessionHandler(ctx, mock(NfcController.class));
        String link = "https://passbook.mobile/t/abcdefghijklmnopqrstuv";
        // Payload of "record 1" in test/vectors/tag-record-read.json.
        String bytes = "EQoACAUgGAALCBgoOEhYaHgBABcACQAKygQttbZh-CaUUeMqtNDEGsWzDuwq7iD6FmQUtEAXZY8IWfpmpC3uiuvUoWwZyA0hXk5n9dDVEHvmJnIf6m5lMg";
        var uri = new NdefReader.Ndef("U", link, new Type2Capture("present", bytes));
        var tag = new NdefReader.Tag("04a2240bff6e80", false, "a", uri, "type2", null, null, null, null);
        tags.tag("r1", "s1", tag);
        var legacy = sent.get(0).getJSONObject("tag");
        assertTrue(legacy.getBoolean("incomplete"));
        assertFalse(legacy.has("record"));

        negotiated[0] = true;
        tags.tag("r2", "s2", tag);
        var read = sent.get(1).getJSONObject("tag");
        assertFalse(read.has("incomplete"));
        assertEquals(bytes, read.getJSONObject("record").getString("bytes"));
        assertEquals("type2", read.getJSONObject("record").getString("location"));
        assertEquals("native", read.getString("source"));

        var malformed = new NdefReader.Ndef("U", link, new Type2Capture("malformed", null));
        tags.tag("r3", "s3", new NdefReader.Tag("04a2240bff6e80", false, "a", malformed, "type2", null, null, null, null));
        var failed = sent.get(2).getJSONObject("tag");
        assertTrue(failed.getBoolean("incomplete"));
        assertEquals("malformed", failed.getJSONObject("record").getString("state"));
        assertFalse(failed.getJSONObject("record").has("bytes"));
        tags.onDestroy();
    }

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
        TagSessionHandler tags = new TagSessionHandler(ctx, nfc);
        JSONObject up = new JSONObject().put("op", "tagSessionHold").put("id", "u1").put("session", "nope").put("intent", "write")
            .put("hold", "01890000-0000-7000-8000-000000000001").put("expiresAt", System.currentTimeMillis() + 60_000);
        tags.handle(up, ctx);
        assertEquals(1, sent.size());
        assertEquals("tagHoldFailed", sent.get(0).getString("event"));
        assertEquals("SESSION_NOT_READ", sent.get(0).getString("code"));
        tags.onDestroy();
    }
}
