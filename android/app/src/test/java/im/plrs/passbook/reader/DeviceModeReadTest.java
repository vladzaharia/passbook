package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.DeviceModeRead.Identity;
import im.plrs.passbook.reader.DeviceModeRead.Kind;
import org.junit.Test;

public class DeviceModeReadTest {
    private static final String JSON = "application/json";
    private static final String PROBLEM = "application/problem+json; charset=utf-8";
    private static final Identity KIOSK = new Identity("d1", "o1", "kiosk", 3, "https://passbook.mobile");

    private static String ok(String type) {
        return "{\"deviceId\":\"d1\",\"orgId\":\"o1\",\"type\":\"" + type + "\",\"configEpoch\":3,\"suspended\":false}";
    }
    private static String revoked(String reason, String extra) {
        return "{\"title\":\"x\",\"status\":401,\"code\":\"SCANNER_REVOKED\",\"reason\":\"" + reason + "\",\"deviceId\":\"d1\"" + extra + "}";
    }

    @Test public void a401MustBeProblemJson() {
        String body = revoked("unpaired", "");
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, "application/json", body).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, "text/html; x=application/problem+json", body).kind);
        assertEquals(Kind.UNAUTHORIZED, DeviceModeRead.parse(401, false, "application/problem+json", body).kind);
    }

    @Test public void foreignMeansAnotherDeviceOrOrg() {
        assertTrue(DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", "").replace("d1", "d9")).foreign(KIOSK));
        assertTrue(DeviceModeRead.parse(401, false, PROBLEM, revoked("removed", ",\"orgId\":\"o2\"")).foreign(KIOSK));
        assertFalse(DeviceModeRead.parse(401, false, PROBLEM, revoked("removed", "")).foreign(KIOSK));
        assertTrue(DeviceModeRead.parse(200, false, JSON, ok("hologram").replace("d1", "d2")).foreign(KIOSK));
        assertFalse(DeviceModeRead.parse(200, false, JSON, ok("hologram")).foreign(KIOSK));
        assertFalse(DeviceModeRead.FAILED.foreign(KIOSK));
    }

    @Test public void aReadRemembersItsOrigin() {
        assertEquals("https://x.example", DeviceModeRead.parse(200, false, JSON, ok("kiosk")).withOrigin("https://x.example").origin);
    }

    @Test public void parsesAStrictOk() {
        DeviceModeRead read = DeviceModeRead.parse(200, false, JSON, ok("kiosk"));
        assertEquals(Kind.TYPE, read.kind);
        assertEquals("d1", read.deviceId);
        assertEquals(3, read.configEpoch);
    }

    @Test public void everythingElseFails() {
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, true, JSON, ok("kiosk")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(302, false, JSON, ok("kiosk")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(500, false, JSON, "{}").kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, "<html>").kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, null).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("}", ",\"x\":1}")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("\"d1\"", "\"\"")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("3,", "-1,")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("false", "\"no\"")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, "{\"type\":\"kiosk\"}").kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, JSON, "{\"code\":\"SCANNER_REVOKED\"}").kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, null, revoked("unpaired", "")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, PROBLEM, revoked("gone", "")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", "").replace("SCANNER_REVOKED", "OTHER")).kind);
        assertEquals(Kind.FAILED, DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", "").replace(",\"deviceId\":\"d1\"", "")).kind);
    }

    @Test public void replacesIsOptionalAndMustBeAnId() {
        assertNull(DeviceModeRead.parse(200, false, JSON, ok("kiosk")).replaces);
        DeviceModeRead read = DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("}", ",\"replaces\":\"d0\"}"));
        assertEquals("d0", read.replaces);
        assertEquals("d0", read.withOrigin("https://x.example").replaces);
        assertTrue(read.replaces(new Identity("d0", "o1", "kiosk", 3, "https://x.example")));
        assertFalse(read.replaces(new Identity("d0", "o2", "kiosk", 3, "https://x.example")));
        assertFalse(read.replaces(new Identity("d1", "o1", "kiosk", 3, "https://x.example")));
        DeviceModeRead own = DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("}", ",\"replaces\":\"d1\"}"));
        assertFalse(own.replaces(KIOSK));
        for (String bad : new String[] { "1", "\"\"", "null", "[]" }) {
            assertEquals(Kind.FAILED, DeviceModeRead.parse(200, false, JSON, ok("kiosk").replace("}", ",\"replaces\":" + bad + "}")).kind);
        }
    }

    @Test public void anUnknownTypeIsNotAFailure() {
        assertEquals(Kind.UNKNOWN_TYPE, DeviceModeRead.parse(200, false, JSON, ok("hologram")).kind);
    }

    @Test public void aTypeReleasesOnlyForTheLockedDeviceAndAStaffType() {
        assertTrue(DeviceModeRead.parse(200, false, JSON, ok("scanner")).releases(KIOSK));
        assertTrue(DeviceModeRead.parse(200, false, JSON, ok("operator")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(200, false, JSON, ok("kiosk")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(200, false, JSON, ok("scanner")).releases(null));
        assertFalse(DeviceModeRead.parse(200, false, JSON, ok("scanner").replace("d1", "d2")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(200, false, JSON, ok("scanner").replace("o1", "o2")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(200, false, JSON, ok("hologram")).releases(KIOSK));
    }

    @Test public void unpairedReleasesOnlyWhenItNamesTheLockedDevice() {
        assertTrue(DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", "")).releases(KIOSK));
        assertTrue(DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", ",\"orgId\":\"o1\"")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", ",\"orgId\":\"o2\"")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", "").replace("d1", "d9")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(401, false, PROBLEM, revoked("removed", "")).releases(KIOSK));
        assertFalse(DeviceModeRead.parse(401, false, PROBLEM, revoked("unpaired", "")).releases(null));
        assertFalse(DeviceModeRead.FAILED.releases(KIOSK));
        assertFalse(DeviceModeRead.NO_COOKIE.releases(KIOSK));
    }
}
