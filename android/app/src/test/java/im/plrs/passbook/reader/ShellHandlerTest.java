package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;

public class ShellHandlerTest {
    private static final String O = "https://passbook.mobile";

    private static final class Fake implements ShellHandler.Platform {
        final List<String> calls = new ArrayList<>();
        boolean ok = true;
        @Override public boolean openSettings(String target) { calls.add("settings:" + target); return ok; }
        @Override public boolean openWindow(String url) { calls.add("window:" + url); return ok; }
    }

    private static final class Capture implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return 1; }
        @Override public boolean feature(String name) { return false; }
        @Override public boolean isReady() { return true; }
    }

    private static ReaderContext context(String origin) {
        ReaderContext ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), mock(ReaderContext.Ui.class));
        ctx.config = origin == null ? null : new ReaderConfig(origin + "/scan", List.of("pass.im.plrs.wallet"), "", "");
        return ctx;
    }

    private static JSONObject op(String op, String... kv) throws Exception {
        JSONObject json = new JSONObject().put("op", op).put("id", "x1");
        for (int i = 0; i < kv.length; i += 2) json.put(kv[i], kv[i + 1]);
        return json;
    }

    @Test public void advertisedOnlyOnTrustedOrigin() {
        assertEquals(List.of("shell"), new ShellHandler(context(O), new Fake(), () -> true, "").features());
        assertEquals(List.of(), new ShellHandler(context(null), new Fake(), () -> true, "").features());
        assertEquals(List.of(), new ShellHandler(context("https://example.com"), new Fake(), () -> true, "").features());
    }

    @Test public void untrustedPageRefused() throws Exception {
        Fake fake = new Fake(); Capture out = new Capture();
        new ShellHandler(context(O), fake, () -> false, "").handle(op("openSettings", "target", "app"), out);
        assertTrue(fake.calls.isEmpty());
        assertEquals("UNSUPPORTED", out.sent.get(0).getString("code"));
        assertFalse(out.sent.get(0).getBoolean("ok"));
    }

    @Test public void settingsRouted() throws Exception {
        Fake fake = new Fake(); Capture out = new Capture();
        ShellHandler handler = new ShellHandler(context(O), fake, () -> true, "");
        handler.handle(op("openSettings", "target", "nfc"), out);
        assertEquals(List.of("settings:nfc"), fake.calls);
        assertTrue(out.sent.get(0).getBoolean("ok"));
        handler.handle(op("openSettings", "target", "bogus"), out);
        assertEquals("NO_TARGET", out.sent.get(1).getString("code"));
        fake.ok = false;
        handler.handle(op("openSettings", "target", "app"), out);
        assertEquals("NO_TARGET", out.sent.get(2).getString("code"));
    }

    @Test public void windowRouted() throws Exception {
        Fake fake = new Fake(); Capture out = new Capture();
        ShellHandler handler = new ShellHandler(context(O), fake, () -> true, "");
        handler.handle(op("openWindow", "kind", "admin", "path", "/admin/x"), out);
        assertEquals(List.of("window:" + O + "/admin/x"), fake.calls);
        handler.handle(op("openWindow", "kind", "admin", "path", "//evil.com"), out);
        assertEquals("PATH_REFUSED", out.sent.get(1).getString("code"));
        fake.ok = false;
        handler.handle(op("openWindow", "kind", "customer", "path", "/scan/display"), out);
        assertEquals("NO_WINDOW", out.sent.get(2).getString("code"));
    }

    @Test public void badIdIgnored() throws Exception {
        Fake fake = new Fake(); Capture out = new Capture();
        new ShellHandler(context(O), fake, () -> true, "").handle(new JSONObject().put("op", "openSettings").put("target", "app"), out);
        assertTrue(out.sent.isEmpty());
        assertTrue(fake.calls.isEmpty());
    }
}
