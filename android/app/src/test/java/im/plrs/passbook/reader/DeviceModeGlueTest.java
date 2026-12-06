package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;
import org.junit.Test;

public final class DeviceModeGlueTest {
    private static final String ORIGIN = "https://passbook.mobile";

    @Test public void lockedStartKeepsScanUrlAndRedirectsEverythingElse() {
        assertEquals(ORIGIN + "/scan?x=1", DeviceModeHandler.lockedStart(true, ORIGIN + "/scan?x=1", ORIGIN));
        assertEquals(ORIGIN + "/scan", DeviceModeHandler.lockedStart(true, null, ORIGIN));
        assertEquals(ORIGIN + "/scan", DeviceModeHandler.lockedStart(true, ORIGIN + "/admin", ORIGIN));
        assertEquals(ORIGIN + "/scan", DeviceModeHandler.lockedStart(true, "https://evil.example/scan", ORIGIN));
    }

    @Test public void thermalStatusMapsOntoThePagesThreeStates() {
        for (int none : new int[] {0, 1, 2}) assertEquals("nominal", DeviceModeHandler.thermalName(none));
        assertEquals("slow", DeviceModeHandler.thermalName(3));
        for (int hot : new int[] {4, 5, 6}) assertEquals("off", DeviceModeHandler.thermalName(hot));
    }

    @Test public void aMissingBatteryReadingIsUnknownNotZero() {
        assertEquals(-1, DeviceModeHandler.batteryPct(-1, 100));
        assertEquals(-1, DeviceModeHandler.batteryPct(50, 0));
        assertEquals(0, DeviceModeHandler.batteryPct(0, 100));
        assertEquals(50, DeviceModeHandler.batteryPct(25, 50));
        assertEquals(100, DeviceModeHandler.batteryPct(120, 100));
    }

    @Test public void unlockedStartIsUntouched() {
        assertNull(DeviceModeHandler.lockedStart(false, null, ORIGIN));
        assertEquals(ORIGIN + "/admin", DeviceModeHandler.lockedStart(false, ORIGIN + "/admin", ORIGIN));
    }

    @Test public void deviceCookieIsFoundByName() {
        assertEquals("__Host-wallet_scan=abc", DeviceModeReader.deviceCookie("a=1; __Host-wallet_scan=abc; b=2"));
        assertNull(DeviceModeReader.deviceCookie("a=1; wallet_scan=abc"));
        assertNull(DeviceModeReader.deviceCookie(null));
    }

    @Test public void onlyHttpsAppOriginsAreReadable() {
        assertTrue(DeviceModeReader.readable(ORIGIN));
        assertFalse(DeviceModeReader.readable("http://passbook.mobile"));
        assertFalse(DeviceModeReader.readable(ReaderConfig.LOCAL_ORIGIN));
    }

    @Test public void releaseReadsPassBookHostsOnly() {
        assertTrue(DeviceModeReader.readable("https://passbook.mobile", false, ""));
        assertTrue(DeviceModeReader.readable("https://eu.passbook.mobile", false, ""));
        assertFalse(DeviceModeReader.readable("https://evil.example", false, ""));
        assertFalse(DeviceModeReader.readable("https://passbook.mobile.evil.example", false, ""));
        assertFalse(DeviceModeReader.readable("https://10.0.2.2:8443", false, "https://10.0.2.2:8443"));
        assertTrue(DeviceModeReader.readable("https://10.0.2.2:8443", true, "https://10.0.2.2:8443"));
        assertFalse(DeviceModeReader.readable("https://evil.example", true, "https://10.0.2.2:8443"));
        assertFalse(DeviceModeReader.readable("https://10.0.2.2:8443", true, ""));
    }

    private static final class Capture implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return 2; }
        @Override public boolean feature(String name) { return true; }
        @Override public boolean isReady() { return true; }
    }

    private static JSONObject op(String op, String id) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "op", op);
        if (id != null) ReaderContext.put(json, "id", id);
        return json;
    }

    @Test public void refusedOpAnswersNotPermittedBeforeAnyHandler() {
        List<String> handled = new ArrayList<>();
        BridgeHandler spy = new BridgeHandler() {
            @Override public Set<String> ops() { return Set.of("openWindow"); }
            @Override public void handle(JSONObject message, BridgeEmitter reply) { handled.add("ran"); }
        };
        BridgeRouter router = new BridgeRouter(List.of(spy), () -> true, op -> { });
        router.gate(message -> false);
        Capture capture = new Capture();
        router.dispatch(op("openWindow", "w1"), capture);
        assertTrue(handled.isEmpty());
        assertEquals(1, capture.sent.size());
        JSONObject refusal = capture.sent.get(0);
        assertEquals("shellResult", refusal.optString("event"));
        assertEquals("w1", refusal.optString("id"));
        assertFalse(refusal.optBoolean("ok", true));
        assertEquals("NOT_PERMITTED", refusal.optString("code"));
    }

    @Test public void refusedOpWithoutIdIsDroppedSilently() {
        BridgeRouter router = new BridgeRouter(List.of(), () -> true, op -> { });
        router.gate(message -> false);
        Capture capture = new Capture();
        router.dispatch(op("openWindow", null), capture);
        assertTrue(capture.sent.isEmpty());
    }

    @Test public void allowedOpReachesItsHandler() {
        List<String> handled = new ArrayList<>();
        BridgeHandler spy = new BridgeHandler() {
            @Override public Set<String> ops() { return Set.of("scanAck"); }
            @Override public void handle(JSONObject message, BridgeEmitter reply) { handled.add("ran"); }
        };
        BridgeRouter router = new BridgeRouter(List.of(spy), () -> true, op -> { });
        router.gate(message -> true);
        router.dispatch(op("scanAck", "a"), new Capture());
        assertEquals(List.of("ran"), handled);
    }
}
