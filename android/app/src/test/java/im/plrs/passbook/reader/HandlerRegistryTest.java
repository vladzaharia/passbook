package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.view.InputDevice;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.MockedStatic;

/** The real handler list, wired as MainActivity wires it, with the page and the status line replaced by fakes. */
public final class HandlerRegistryTest {
    private static final class Page implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        final Set<String> features = new HashSet<>(Set.of("scanAck", "scanSettle"));
        int version = 2;
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return version; }
        @Override public boolean feature(String name) { return features.contains(name); }
        @Override public boolean isReady() { return true; }
        JSONObject last() { return sent.get(sent.size() - 1); }
    }

    private static final class Screen implements ReaderContext.Ui {
        final List<String> notices = new ArrayList<>();
        final List<Integer> colors = new ArrayList<>();
        @Override public void notice(String text) { notices.add(text); }
        @Override public void noticeColor(int color) { colors.add(color); }
        @Override public void scanLabel(String text) { }
        String lastNotice() { return notices.get(notices.size() - 1); }
    }

    private Page page;
    private Screen screen;
    private ReaderContext ctx;
    private HandlerRegistry registry;
    private BridgeRouter router;
    private final List<String> unclaimed = new ArrayList<>();

    private MockedStatic<InputDevice> inputs;

    @After public void tearDown() { inputs.close(); }

    @Before public void setUp() {
        inputs = mockStatic(InputDevice.class);
        inputs.when(InputDevice::getDeviceIds).thenReturn(new int[0]);
        Activity activity = mock(Activity.class);
        when(activity.getPackageManager()).thenReturn(mock(PackageManager.class));
        when(activity.getPackageName()).thenReturn("im.plrs.passbook.reader");
        when(activity.getSharedPreferences(anyString(), anyInt())).thenReturn(mock(SharedPreferences.class));
        page = new Page();
        screen = new Screen();
        ctx = new ReaderContext(activity, mock(Handler.class), screen);
        ctx.config = new ReaderConfig("https://passbook.mobile/scan", List.of("pass.im.plrs.wallet"), "", "");
        ctx.foreground = true;
        ctx.out = page;
        registry = new HandlerRegistry(ctx);
        router = new BridgeRouter(registry.all(), () -> ctx.foreground, unclaimed::add);
        ctx.features = router::features;
    }

    private static JSONObject json(String key, Object value) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, key, value);
        return json;
    }

    private static JSONObject op(String name) { return json("op", name); }

    private JSONObject barcodeEvent() {
        JSONObject event = ctx.message("scan");
        ReaderContext.put(event, "source", "barcode");
        return event;
    }

    @Test public void ignoredOpsComeLastAndNoOpIsClaimedTwice() {
        List<BridgeHandler> all = registry.all();
        assertTrue(all.get(all.size() - 1) instanceof IgnoredOpsHandler);
        BridgeRouter.requireUniqueOps(all);
    }

    @Test public void brightnessHandlerIsRegisteredSoTeardownReachesIt() {
        assertTrue(registry.all().stream().anyMatch(handler -> handler instanceof BrightnessHandler));
    }

    @Test public void featuresAreScanAckScanSettleNativeSignInDisplaysAndInsets() {
        assertEquals(List.of("scanAck", "scanSettle", "nativeSignIn", "shell", "displays", "insets", "crashReports", "deviceMode", "power"), router.features());
    }

    @Test public void helloTellsEveryHandlerBeforeReadyIsSent() {
        int[] sentAtHello = {-1};
        List<BridgeHandler> all = new ArrayList<>(registry.all());
        all.add(new BridgeHandler() {
            @Override public void onHello() { sentAtHello[0] = page.sent.size(); }
        });
        new BridgeRouter(all, () -> true, unclaimed::add).dispatch(op("hello"), ctx);
        assertEquals(0, sentAtHello[0]);
        assertEquals(1, page.sent.size());
        JSONObject ready = page.last();
        assertEquals("ready", ready.optString("event"));
        assertEquals(2, ready.optInt("version"));
        assertEquals("[\"scanAck\",\"scanSettle\",\"nativeSignIn\",\"shell\",\"displays\",\"insets\",\"crashReports\",\"deviceMode\",\"power\"]", ready.optJSONArray("features").toString());
        assertFalse(ready.optBoolean("diagnostics"));
        assertFalse(ready.optBoolean("ecp"));
    }

    @Test public void everyHelloGetsItsOwnReady() {
        router.dispatch(op("hello"), ctx);
        router.dispatch(op("hello"), ctx);
        assertEquals(2, page.sent.size());
        assertEquals("ready", page.sent.get(0).optString("event"));
        assertEquals("ready", page.sent.get(1).optString("event"));
    }

    @Test public void nativeSignInIsOnlyListedWhereItCanComplete() {
        ctx.config = new ReaderConfig("https://wallet.plrs.im/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of("scanAck", "scanSettle", "displays", "insets", "crashReports", "deviceMode", "power"), router.features());
        ctx.config = new ReaderConfig("https://passbook.mobile/scan", List.of("pass.im.plrs.wallet"), "", "");
        assertEquals(List.of("scanAck", "scanSettle", "nativeSignIn", "shell", "displays", "insets", "crashReports", "deviceMode", "power"), router.features());
    }

    @Test public void helloIsServedWhileTheActivityIsPaused() {
        ctx.foreground = false;
        router.dispatch(op("hello"), ctx);
        assertEquals("ready", page.last().optString("event"));
    }

    @Test public void diagnosticsFollowTheLocalConfig() {
        ctx.config = new ReaderConfig("", List.of("pass.im.plrs.wallet"), "", "");
        router.dispatch(op("hello"), ctx);
        assertTrue(page.last().optBoolean("diagnostics"));
    }

    @Test public void unknownOpsGetANoticeButIgnoredOnesDoNot() {
        router.dispatch(op("bogus"), ctx);
        router.dispatch(op("nfcRead"), ctx);
        router.dispatch(op("customerStatus"), ctx);
        router.dispatch(op("customerBranding"), ctx);
        assertEquals(List.of("bogus"), unclaimed);
        ctx.foreground = false;
        router.dispatch(op("bogus"), ctx);
        assertEquals(List.of("bogus"), unclaimed);
    }

    @Test public void aReadWaitsForItsAckBeforeTheNextOne() {
        assertTrue(registry.scan.deliver(barcodeEvent(), "one"));
        String id = page.last().optString("id");
        assertFalse(id.isEmpty());
        assertFalse(registry.scan.deliver(barcodeEvent(), "two"));
        assertEquals("Finish the current scan first.", screen.lastNotice());
        router.dispatch(op("scanAck"), ctx);
        assertFalse(registry.scan.deliver(barcodeEvent(), "two"));
        JSONObject ack = op("scanAck");
        ReaderContext.put(ack, "id", id);
        router.dispatch(ack, ctx);
        assertTrue(registry.scan.deliver(barcodeEvent(), "two"));
    }

    @Test public void aVerdictOnlyCountsForTheReadItAnswers() {
        registry.scan.deliver(barcodeEvent(), "one");
        String id = page.last().optString("id");
        JSONObject ack = op("scanAck");
        ReaderContext.put(ack, "id", id);
        router.dispatch(ack, ctx);
        JSONObject wrong = op("result");
        ReaderContext.put(wrong, "id", "someone-else"); ReaderContext.put(wrong, "outcome", "accepted");
        router.dispatch(wrong, ctx);
        assertTrue(screen.colors.isEmpty());
        JSONObject invalid = op("result");
        ReaderContext.put(invalid, "id", id); ReaderContext.put(invalid, "outcome", "maybe");
        router.dispatch(invalid, ctx);
        assertTrue(screen.colors.isEmpty());
        JSONObject right = op("result");
        ReaderContext.put(right, "id", id); ReaderContext.put(right, "outcome", "accepted");
        router.dispatch(right, ctx);
        assertEquals(1, screen.colors.size());
    }

    @Test public void withoutScanAckTheReadIsNotAcknowledged() {
        page.features.remove("scanAck");
        assertTrue(registry.scan.deliver(barcodeEvent(), "one"));
        String id = page.last().optString("id");
        assertFalse(registry.scan.deliver(barcodeEvent(), "two"));
        JSONObject result = op("result");
        ReaderContext.put(result, "id", id); ReaderContext.put(result, "outcome", "rejected");
        router.dispatch(result, ctx);
        assertTrue(registry.scan.deliver(barcodeEvent(), "two"));
    }

    @Test public void aLocalConfigCapturesInsteadOfWaitingForAVerdict() {
        ctx.config = new ReaderConfig("", List.of("pass.im.plrs.wallet"), "", "");
        assertTrue(registry.scan.deliver(barcodeEvent(), "one"));
        assertEquals("Read captured · unverified", screen.lastNotice());
        String id = page.last().optString("id");
        JSONObject result = op("result");
        ReaderContext.put(result, "id", id); ReaderContext.put(result, "outcome", "accepted");
        router.dispatch(result, ctx);
        assertTrue(screen.colors.isEmpty());
        JSONObject captured = op("captured");
        ReaderContext.put(captured, "id", id);
        router.dispatch(captured, ctx);
        assertTrue(registry.scan.deliver(barcodeEvent(), "two"));
    }

    @Test public void aReadWhilePausedOrNotConnectedIsRefused() {
        ctx.foreground = false;
        assertFalse(registry.scan.deliver(barcodeEvent(), "one"));
        assertEquals("Connect the verifier before scanning.", screen.lastNotice());
        assertTrue(page.sent.isEmpty());
    }

    @Test public void cameraPermissionResultsOnlyCountForItsRequestCode() {
        int[] reports = {0};
        ctx.report = () -> reports[0]++;
        registry.camera.onRequestPermissionsResult(11, new String[] {"android.permission.CAMERA"}, new int[0]);
        assertEquals(0, reports[0]);
        registry.camera.onRequestPermissionsResult(10, new String[] {"android.permission.CAMERA"}, new int[0]);
        assertEquals(1, reports[0]);
    }

    @Test public void barcodesAreValidatedThenDelivered() {
        registry.barcode.barcode("");
        assertEquals("Invalid barcode. Scan it again.", screen.lastNotice());
        registry.barcode.barcode("A\nB");
        assertEquals("Invalid barcode. Scan it again.", screen.lastNotice());
        assertTrue(page.sent.isEmpty());
        registry.barcode.barcode("ABC123");
        assertEquals("barcode", page.last().optString("source"));
        assertEquals("ABC123", page.last().optString("value"));
    }

    @Test public void nfcErrorsBecomeStatusTextUnlessAReadIsInFlight() {
        registry.nfc.error("TAP_LOST");
        assertEquals("Hold the phone steady and tap again.", screen.lastNotice());
        registry.nfc.error("SOMETHING_NEW");
        assertEquals("Reader error (SOMETHING_NEW). Tap again.", screen.lastNotice());
        registry.scan.deliver(barcodeEvent(), "one");
        int before = screen.notices.size();
        registry.nfc.error("TAP_LOST");
        assertEquals(before, screen.notices.size());
    }

    @Test public void tagReadsAreIgnoredOnVersionOne() {
        page.version = 1;
        registry.nfc.tag(null);
        assertTrue(page.sent.isEmpty());
    }

    @Test public void assignDisplaysIsAnsweredAndRefusedWithoutAnyDisplay() {
        JSONObject assign = new JSONObject();
        ReaderContext.put(assign, "external", "customer");
        JSONObject message = op("assignDisplays");
        ReaderContext.put(message, "id", "a1"); ReaderContext.put(message, "assign", assign);
        router.dispatch(message, ctx);
        assertEquals("displaysResult", page.last().optString("event"));
        assertEquals("a1", page.last().optString("id"));
        assertFalse(page.last().optBoolean("ok"));
        assertEquals("REGION_UNAVAILABLE", page.last().optString("code"));
        assertTrue(unclaimed.isEmpty());
    }

    @Test public void displayPostAndCustomerOpsAreClaimedAndDroppedWithoutASecondaryPage() {
        JSONObject post = op("displayPost");
        ReaderContext.put(post, "region", "external"); ReaderContext.put(post, "message", new JSONObject());
        router.dispatch(post, ctx);
        JSONObject status = op("customerStatus");
        ReaderContext.put(status, "status", "accepted");
        router.dispatch(status, ctx);
        assertTrue(page.sent.isEmpty());
        assertTrue(unclaimed.isEmpty());
    }
}
