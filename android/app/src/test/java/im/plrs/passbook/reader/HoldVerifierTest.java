package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.TagHold;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;

public class HoldVerifierTest {
    private static final String ID = "01890000-0000-7000-8000-000000000001";
    private static final String UID = "04A1B2C3D4E580";
    private static final long NOW = 1_000_000L;

    private ServerSocket server;
    private String base;
    private final AtomicReference<String> seenUid = new AtomicReference<>();
    private final AtomicReference<String> seenCookie = new AtomicReference<>();
    private volatile int status = 200;
    private volatile String body = "";
    private volatile String location;
    private volatile String type = "application/json";
    private final java.util.concurrent.atomic.AtomicReference<String> seenPath = new java.util.concurrent.atomic.AtomicReference<>();

    @Before public void start() throws Exception {
        server = new ServerSocket(0, 5, InetAddress.getLoopbackAddress());
        Thread t = new Thread(() -> {
            while (!server.isClosed()) {
                try (Socket s = server.accept()) {
                    BufferedReader in = new BufferedReader(new InputStreamReader(s.getInputStream(), StandardCharsets.ISO_8859_1));
                    String line;
                    seenUid.set(null);
                    seenCookie.set(null);
                    seenPath.set(null);
                    while ((line = in.readLine()) != null && !line.isEmpty()) {
                        if (line.startsWith("GET ")) seenPath.set(line.split(" ")[1]);
                        String l = line.toLowerCase(java.util.Locale.ROOT);
                        if (l.startsWith("x-tag-uid:")) seenUid.set(line.substring(10).trim());
                        if (l.startsWith("cookie:")) seenCookie.set(line.substring(7).trim());
                    }
                    byte[] out = body.getBytes(StandardCharsets.UTF_8);
                    String head = "HTTP/1.1 " + status + " X\r\n" + (location != null ? "Location: " + location + "\r\n" : "")
                        + "Content-Type: " + type + "\r\nContent-Length: " + out.length + "\r\nConnection: close\r\n\r\n";
                    OutputStream o = s.getOutputStream();
                    o.write(head.getBytes(StandardCharsets.ISO_8859_1));
                    o.write(out);
                    o.flush();
                } catch (Exception e) {
                    // closed
                }
            }
        });
        t.setDaemon(true);
        t.start();
        base = "http://127.0.0.1:" + server.getLocalPort();
    }

    @After public void stop() throws Exception { server.close(); }

    private static String hold(String uid, String intent, String lock, long expires) {
        return "{\"id\":\"" + ID + "\",\"intent\":\"" + intent + "\",\"uid\":\"" + uid + "\",\"lock\":\"" + lock + "\",\"expiresAt\":" + expires + ",\"state\":\"started\"}";
    }

    private TagHold.Verdict verify(String intent, String uid) {
        return HoldVerifier.verify((id, u) -> HoldVerifier.fetch(base, "__Host-wallet_scan=abc", id, u), ID, intent, uid, () -> NOW);
    }

    @Test public void verifiedHoldIsFetchedWithUidAndCookie() {
        body = hold(UID, "write", "password", NOW + 60_000);
        TagHold.Verdict v = verify("write", UID.toLowerCase());
        assertTrue(v.ok());
        assertEquals(NOW + 60_000, v.expiresAt());
        assertEquals(UID, seenUid.get());
        assertEquals("__Host-wallet_scan=abc", seenCookie.get());
    }

    @Test public void windowIsCapped() {
        body = hold(UID, "write", "none", NOW + 3_600_000);
        assertEquals(NOW + 300_000, verify("write", UID).expiresAt());
    }

    @Test public void uidMismatchIsRefused() {
        body = hold("04FFFFFFFFFFFF", "write", "permanent", NOW + 60_000);
        assertEquals(TagHold.UID_MISMATCH, verify("write", UID).code());
    }

    @Test public void intentMismatchAndExpiryAreRefused() {
        body = hold(UID, "program", "none", NOW + 60_000);
        assertEquals(TagHold.INTENT_MISMATCH, verify("write", UID).code());
        body = hold(UID, "write", "none", NOW);
        assertEquals(TagHold.EXPIRED, verify("write", UID).code());
    }

    @Test public void notFoundFailsClosed() {
        status = 404; body = hold(UID, "write", "permanent", NOW + 60_000);
        assertEquals(TagHold.UNVERIFIED, verify("write", UID).code());
    }

    @Test public void redirectFailsClosed() {
        status = 302; location = base + "/elsewhere"; body = hold(UID, "write", "permanent", NOW + 60_000);
        assertNull(HoldVerifier.fetch(base, "c=1", ID, UID));
        assertEquals(TagHold.UNVERIFIED, verify("write", UID).code());
    }

    @Test public void networkErrorFailsClosed() throws Exception {
        server.close();
        assertEquals(TagHold.UNVERIFIED, verify("write", UID).code());
    }

    @Test public void garbageAndOversizeBodiesFailClosed() {
        body = "not json";
        assertEquals(TagHold.UNVERIFIED, verify("write", UID).code());
        body = "x".repeat(5000);
        assertNull(HoldVerifier.fetch(base, "c=1", ID, UID));
    }

    @Test public void inventedIdsAndUidsNeverReachTheNetwork() {
        HoldVerifier.Source never = (id, uid) -> { throw new AssertionError("fetched"); };
        long now = NOW;
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify(never, "h1", "write", UID, () -> now).code());
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify(never, ID + "/../x", "write", UID, () -> now).code());
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify(never, ID, "write", "zz", () -> now).code());
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify(null, ID, "write", UID, () -> now).code());
        assertFalse(HoldVerifier.validHoldId(null));
        assertTrue(HoldVerifier.validHoldId(ID));
    }

    @Test public void sourceFailureFailsClosed() {
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify((id, u) -> { throw new IllegalStateException(); }, ID, "write", UID, () -> NOW).code());
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify((id, u) -> null, ID, "write", UID, () -> NOW).code());
    }

    @Test public void requestGoesToTheApiPath() {
        body = hold(UID, "write", "permanent", NOW + 60_000);
        verify("write", UID);
        assertEquals("/api/v1/scan/tags/writes/" + ID + "/hold", seenPath.get());
        assertEquals(base + "/api/v1/scan/tags/writes/" + ID + "/hold", HoldVerifier.url(base, ID));
    }

    @Test public void nonJsonContentTypeFailsClosed() {
        type = "text/html"; body = hold(UID, "write", "permanent", NOW + 60_000);
        assertNull(HoldVerifier.fetch(base, "c=1", ID, UID));
    }

    @Test public void oddLengthUidsNeverReachTheNetwork() {
        HoldVerifier.Source never = (id, uid) -> { throw new AssertionError("fetched"); };
        assertEquals(TagHold.UNVERIFIED, HoldVerifier.verify(never, ID, "write", "04A1B2C3D", () -> NOW).code());
    }
}
