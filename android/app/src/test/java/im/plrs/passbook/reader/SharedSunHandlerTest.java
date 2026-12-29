package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.nfc.NfcAdapter;
import android.os.Handler;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

public final class SharedSunHandlerTest {
    private static final String ORIGIN = "https://passbook.mobile";
    private static final String PATH = "test/vectors/shared-sun-capture.json";
    private static final long NOW = 1_799_999_990_000L;
    private static final String FEATURE = "sharedSunCapture";
    private static final SharedSunHost.Binding SCANNER = binding(SharedSunHost.Role.SCANNER, "test", null);
    private static SharedSunHost.Binding binding(SharedSunHost.Role role, String mode, String passId) {
        return new SharedSunHost.Binding(ORIGIN, mode, "passbook-test", "org", "actor", "session",
            "managed-reader", 2, 3, role, passId);
    }

    private static final class Host implements SharedSunHost {
        Binding binding = SCANNER;
        Listener read;
        SharedSunProtocol.Intent authorized;
        int starts, cancels;
        @Override public Binding current() { return binding; }
        @Override public boolean authorized(Binding expected, SharedSunProtocol.Intent intent) {
            return expected.equals(binding) && intent.equals(authorized);
        }
        @Override public void start(Binding expected, SharedSunProtocol.Intent intent, Listener listener) {
            starts++;
            read = listener;
        }
        @Override public void cancel(Listener listener) {
            assertSame(read, listener);
            cancels++;
        }
    }

    private final Host host = new Host();
    private final List<JSONObject> sent = new ArrayList<>();
    private final List<Runnable> queued = new ArrayList<>();
    private final BridgeEmitter page = new BridgeEmitter() {
        @Override public boolean send(JSONObject event) { return sent.add(event); }
        @Override public boolean isReady() { return true; }
        @Override public int version() { return version; }
        @Override public boolean feature(String name) { return negotiated && FEATURE.equals(name); }
    };
    private JSONObject vectors, capture, cancel, sealed;
    private SharedSunHandler handler;
    private ReaderContext ctx;
    private Runnable timer;
    private boolean idle = true;
    private boolean negotiated = true;
    private int version = 2;
    private long wall = NOW, elapsed;
    private int suspended, resumed;

    @Before public void setup() throws Exception {
        Path root = Path.of("").toAbsolutePath();
        while (root != null && !Files.exists(root.resolve(PATH))) root = root.getParent();
        assertNotNull(root);
        vectors = new JSONObject(new String(Files.readAllBytes(root.resolve(PATH)), StandardCharsets.UTF_8));
        JSONArray valid = vectors.getJSONArray("valid");
        capture = valid.getJSONObject(0);
        cancel = valid.getJSONObject(1);
        sealed = valid.getJSONObject(2).getJSONObject("sealed");
        host.authorized = SharedSunProtocol.parse(capture).intent();
        Handler main = mock(Handler.class);
        when(main.post(any())).thenAnswer(call -> queued.add(call.getArgument(0)));
        when(main.postDelayed(any(), anyLong())).thenAnswer(call -> {
            timer = call.getArgument(0);
            assertEquals(10_000L, (long) call.getArgument(1));
            return true;
        });
        ctx = new ReaderContext(mock(Activity.class), main, mock(ReaderContext.Ui.class));
        ctx.config = new ReaderConfig(ORIGIN + "/scan", List.of(ReaderConfig.DEFAULT_ID), "", "");
        ctx.out = page;
        ctx.foreground = true;
        ctx.page.pageStarted(ctx.config.url());
        handler = new SharedSunHandler(ctx, host, () -> idle, () -> suspended++, () -> resumed++,
            () -> wall, () -> elapsed);
    }

    private void drain() { while (!queued.isEmpty()) queued.remove(0).run(); }
    private void start() { handler.handle(capture, ctx); }
    private void cancel() { handler.handle(cancel, ctx); }
    private static void assertFrame(JSONObject expected, JSONObject actual) {
        assertEquals(expected.length(), actual.length());
        for (java.util.Iterator<String> keys = expected.keys(); keys.hasNext();) {
            String name = keys.next();
            if (expected.opt(name) instanceof JSONObject nested) assertFrame(nested, actual.optJSONObject(name));
            else assertEquals(expected.optString(name), actual.optString(name));
        }
    }

    private void cancelled() throws Exception {
        assertEquals(1, sent.size());
        assertFrame(vectors.getJSONArray("valid").getJSONObject(3), sent.get(0));
    }

    @Test public void enforcesEverySharedFrameVector() throws Exception {
        JSONArray valid = vectors.getJSONArray("valid");
        assertNotNull(SharedSunProtocol.parse(capture));
        assertNotNull(SharedSunProtocol.parse(cancel));
        JSONObject packet = SharedSunProtocol.envelope(sealed, SCANNER);
        assertFrame(valid.getJSONObject(2), SharedSunProtocol.event(capture.getString("id"), packet));
        JSONArray invalid = vectors.getJSONArray("invalid");
        for (int i = 0; i < invalid.length(); i++) {
            JSONObject frame = invalid.getJSONObject(i);
            if (frame.has("op")) assertNull(SharedSunProtocol.parse(frame));
            else if (FEATURE.equals(frame.opt("event")) && frame.length() == 4)
                assertNull(SharedSunProtocol.envelope(frame.optJSONObject("sealed"), SCANNER));
            else assertTrue(frame.length() != 4 || !FEATURE.equals(frame.opt("event")));
        }
    }
    @Test public void requiresTheNativeHostAndNegotiatedVersion() throws Exception {
        SharedSunHandler disabled = new SharedSunHandler(ctx, null, () -> true, () -> {}, () -> {});
        assertTrue(disabled.features().isEmpty());
        disabled.handle(capture, ctx);
        assertTrue(sent.isEmpty());
        assertEquals(0, host.starts);
        version = 1;
        assertTrue(handler.features().isEmpty());
        start();
        version = 2;
        negotiated = false;
        assertTrue(handler.features().isEmpty());
        start();
        negotiated = true;
        host.binding = null;
        assertTrue(handler.features().isEmpty());
        start();
        assertEquals(0, host.starts);
    }

    @Test public void keepsReadersAndKeysQuietUntilActualRemoval() throws Exception {
        assertEquals(List.of(FEATURE), handler.features());
        start();
        start();
        assertEquals(1, host.starts);
        assertEquals(1, suspended);
        assertTrue(handler.onKeyEvent(null));
        for (String event : List.of("scan", "tagSession", "readerCard", "readerApdu", "apdu", "tagCommand"))
            assertFalse(ctx.send(ctx.message(event)));
        host.read.sealed(sealed);
        host.read.sealed(sealed);
        drain();
        assertEquals(1, sent.size());
        assertFrame(vectors.getJSONArray("valid").getJSONObject(2), sent.get(0));
        assertTrue(handler.onKeyEvent(null));
        assertEquals(0, resumed);
        host.read.removed();
        drain();
        assertFalse(handler.onKeyEvent(null));
        assertEquals(1, resumed);
        start();
        assertEquals(1, host.starts);
    }
    @Test public void cancelMustMatchTheIdAndSuppressesQueuedCallbacks() throws Exception {
        start();
        handler.handle(new JSONObject(cancel.toString()).put("id", "01900000-0000-7000-8000-000000000009"), ctx);
        assertTrue(sent.isEmpty());
        host.read.sealed(sealed);
        cancel();
        cancel();
        drain();
        cancelled();
        assertEquals(1, host.cancels);
        assertTrue(ctx.sharedCapture.getAsBoolean());
        host.read.removed();
        drain();
        assertFalse(ctx.sharedCapture.getAsBoolean());
        JSONObject duplicate = new JSONObject(capture.toString()).put("id", "01900000-0000-7000-8000-000000000003");
        handler.handle(duplicate, ctx);
        assertEquals(1, host.starts);
        assertEquals(2, sent.size());
    }
    @Test public void refusesStaleAuthorityEvenAfterAnEnvelopeWasQueued() throws Exception {
        start();
        host.read.sealed(sealed);
        host.binding = new SharedSunHost.Binding(ORIGIN, "test", "passbook-test", "org", "actor", "next",
            "managed-reader", 2, 3, SharedSunHost.Role.SCANNER, null);
        drain();
        cancelled();
        assertEquals(1, host.cancels);
    }

    @Test public void rejectsUnknownFieldsAndWrongGenerationWithoutForwardingAnyValues() throws Exception {
        start();
        host.read.sealed(new JSONObject(sealed.toString()).put("uid", "untrusted"));
        drain();
        cancelled();
        assertNull(SharedSunProtocol.envelope(new JSONObject(sealed.toString()).put("readerGeneration", 3), SCANNER));
        assertNull(SharedSunProtocol.envelope(new JSONObject(sealed.toString()).put("readerId", "other"), SCANNER));
    }

    @Test public void monotonicTimeoutAndLateRemovalDoNotDeliverAnEnvelope() throws Exception {
        start();
        elapsed = 10_000;
        wall -= 1000;
        host.read.sealed(sealed);
        drain();
        timer.run();
        cancelled();
        assertEquals(1, host.cancels);
        assertEquals(0, resumed);
        host.read.removed();
        drain();
        assertEquals(1, resumed);
    }

    @Test public void rejectsAStaleDeadlineAndAnOccupiedTransport() throws Exception {
        wall += 10_000;
        start();
        cancelled();
        assertEquals(0, host.starts);
        wall = NOW;
        idle = false;
        capture.put("id", "01900000-0000-7000-8000-000000000005");
        start();
        assertEquals(0, host.starts);
        assertEquals(2, sent.size());
    }

    @Test public void lifecycleAndNewPageSuppressOldCompletions() throws Exception {
        start();
        host.read.sealed(sealed);
        handler.onHello();
        handler.onPause();
        handler.onRendererGone(true);
        handler.onDestroy();
        host.read.removed();
        drain();
        assertTrue(sent.isEmpty());
        assertEquals(1, host.cancels);
        assertEquals(0, resumed);
    }

    @Test public void bindsTheHandoverToTheAccountOrExactPassAndPrivateIntent() throws Exception {
        var holder = SharedSunHost.Role.HOLDER;
        host.binding = binding(holder, "test", "pass-a");
        assertTrue(handler.features().isEmpty());
        ctx.page.pageStarted(ORIGIN + "/account");
        assertFalse(binding(holder, "live", "pass-a").eligible());
        assertFalse(binding(holder, "test", null).eligible());
        assertFalse(binding(SharedSunHost.Role.SCANNER, "test", "pass-a").eligible());
        assertEquals(List.of(FEATURE), handler.features());
        ctx.page.pageStarted(ORIGIN + "/passes/pass-b");
        assertTrue(handler.features().isEmpty());
        ctx.page.pageStarted(ORIGIN + "/passes/pass-a");
        ctx.foreground = false;
        assertTrue(handler.features().isEmpty());
        ctx.foreground = true;
        assertEquals(List.of(FEATURE), handler.features());
        capture.getJSONObject("intent").put("actionId", "handover");
        host.authorized = SharedSunProtocol.parse(capture).intent();
        start();
        assertEquals(1, host.starts);
        ctx.page.live(() -> ORIGIN + "/scan");
        host.read.sealed(sealed);
        drain();
        cancelled();
    }

    @Test public void rejectsTheWrongReplyChannelAndUnnegotiatedPage() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        Object proxy = new Object();
        JSONObject hello = new JSONObject().put("op", "hello").put("version", 2)
            .put("versions", new JSONArray(List.of(2))).put("features", new JSONArray(List.of(FEATURE)));
        assertTrue(session.accept(hello, proxy));
        assertFalse(session.accept(capture, new Object()));
        assertTrue(session.accept(capture, proxy));
        hello.put("features", new JSONArray());
        assertTrue(session.accept(hello, proxy));
        assertFalse(session.accept(capture, proxy));
    }

    @Test public void replaysOnlyTheLatestStartAfterRemoval() throws Exception { rearm("start", 1); }
    @Test public void stopWinsBeforeRemoval() throws Exception { rearm("stop", 0); }
    @Test public void navigationDropsThePreviousPagesStart() throws Exception { rearm("navigate", 0); }

    private void rearm(String last, int expected) throws Exception {
        NfcAdapter adapter = mock(NfcAdapter.class);
        PackageManager packages = mock(PackageManager.class);
        when(ctx.activity.getPackageManager()).thenReturn(packages);
        when(packages.hasSystemFeature(PackageManager.FEATURE_NFC)).thenReturn(true);
        when(adapter.isEnabled()).thenReturn(true);
        try (var adapters = mockStatic(NfcAdapter.class); var receivers = mockStatic(androidx.core.content.ContextCompat.class)) {
            adapters.when(() -> NfcAdapter.getDefaultAdapter(ctx.activity)).thenReturn(adapter);
            NfcHandler nfc = new NfcHandler(ctx);
            ScanHandler scan = new ScanHandler(ctx, nfc);
            nfc.bind(scan); nfc.onResume();
            handler = new SharedSunHandler(ctx, host, () -> true, nfc.controller::stop,
                scan::resumeReader, () -> wall, () -> elapsed);
            scan.handle(new JSONObject().put("op", "stop"), ctx);
            start();
            host.read.sealed(sealed);
            drain();
            scan.handle(new JSONObject().put("op", "start"), ctx);
            if (last.equals("stop")) scan.handle(new JSONObject().put("op", "stop"), ctx);
            if (last.equals("navigate")) {
                handler.onPageStarted();
                scan.onPageStarted();
            }
            assertFalse(nfc.controller.isReading());
            host.read.removed(); host.read.removed();
            drain();
            assertEquals(expected == 1, nfc.controller.isReading());
            verify(adapter, times(expected)).enableReaderMode(any(), any(), org.mockito.ArgumentMatchers.anyInt(), any());
            nfc.onPause(); nfc.onDestroy();
        }
    }
}
