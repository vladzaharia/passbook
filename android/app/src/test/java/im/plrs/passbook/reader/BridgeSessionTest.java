package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class BridgeSessionTest {
    private static JSONObject json(String text) throws Exception { return new JSONObject(text); }

    private static final String HELLO = "{\"version\":2,\"op\":\"hello\",\"versions\":[1,2],\"features\":[\"nativeSignIn\",\"insets\"]}";

    @Test public void helloAfterPageStartIsReadyAndAnswerable() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        Object proxy = new Object();
        session.pageStarted(true);
        assertTrue(session.accept(json(HELLO), proxy));
        assertTrue(session.canSend());
        assertTrue(session.isReady());
        assertSame(proxy, session.replyChannel());
        assertEquals(2, session.version());
        assertTrue(session.feature("nativeSignIn"));
    }

    @Test public void helloBeforeAnyPageStartIsStillAnswered() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        Object proxy = new Object();
        assertTrue(session.accept(json(HELLO), proxy));
        assertTrue(session.canSend());
        assertSame(proxy, session.replyChannel());
    }

    @Test public void helloAfterAnUntrustedPageStartIsRefused() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.pageStarted(false);
        assertFalse(session.accept(json(HELLO), new Object()));
        assertFalse(session.canSend());
        assertFalse(session.isReady());
    }

    @Test public void lateHelloFromTheOutgoingPageCannotRetrustAnUntrustedPage() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.pageStarted(true);
        session.accept(json(HELLO), new Object());
        session.pageStarted(false);
        assertFalse(session.accept(json(HELLO), new Object()));
        assertFalse(session.isReady());
        assertNull(session.replyChannel());
    }

    @Test public void helloBeforeItsOwnPageStartKeepsTheSession() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        Object proxy = new Object();
        assertTrue(session.accept(json(HELLO), proxy));
        assertTrue(session.pageStarted(true));
        assertTrue(session.canSend());
        assertSame(proxy, session.replyChannel());
        assertEquals(2, session.version());
        assertTrue(session.feature("nativeSignIn"));
        assertTrue(session.accept(json("{\"version\":2,\"op\":\"start\"}"), proxy));
    }

    @Test public void helloOfTheNewPageBeatingItsStartKeepsTheNewSession() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        Object first = new Object();
        Object second = new Object();
        session.pageStarted(true);
        session.accept(json(HELLO), first);
        session.accept(json("{\"version\":1,\"op\":\"hello\"}"), second);
        assertTrue(session.pageStarted(true));
        assertSame(second, session.replyChannel());
        assertEquals(1, session.version());
    }

    @Test public void normalPageStartAfterHelloStillDropsTheSession() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.pageStarted(true);
        session.accept(json(HELLO), new Object());
        assertFalse(session.pageStarted(true));
        assertFalse(session.isReady());
    }

    @Test public void earlyHelloDoesNotSurviveAnUntrustedPageStart() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.accept(json(HELLO), new Object());
        assertFalse(session.pageStarted(false));
        assertFalse(session.isReady());
        assertFalse(session.pageStarted(true));
    }

    @Test public void secondHelloReplacesTheReplyChannelAndFeatures() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        Object first = new Object();
        Object second = new Object();
        assertTrue(session.accept(json(HELLO), first));
        assertTrue(session.accept(json("{\"version\":1,\"op\":\"hello\"}"), second));
        assertSame(second, session.replyChannel());
        assertEquals(1, session.version());
        assertFalse(session.feature("nativeSignIn"));
    }

    @Test public void pageStartDropsTheOldSession() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.pageStarted(true);
        session.accept(json(HELLO), new Object());
        session.pageStarted(true);
        assertFalse(session.isReady());
        assertFalse(session.canSend());
        assertNull(session.replyChannel());
        assertEquals(1, session.version());
        assertFalse(session.feature("nativeSignIn"));
        assertFalse(session.accept(json("{\"version\":1,\"op\":\"stop\"}"), new Object()));
    }

    @Test public void commandsBeforeHelloAreNotDelivered() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.pageStarted(true);
        assertFalse(session.accept(json("{\"version\":1,\"op\":\"start\"}"), new Object()));
    }

    @Test public void versionMismatchAfterHelloIsDropped() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        session.accept(json("{\"version\":1,\"op\":\"hello\"}"), new Object());
        assertFalse(session.accept(json("{\"version\":2,\"op\":\"start\"}"), new Object()));
        assertTrue(session.accept(json("{\"version\":1,\"op\":\"start\"}"), new Object()));
    }

    @Test public void unknownVersionIsDropped() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        assertFalse(session.accept(json("{\"version\":3,\"op\":\"hello\"}"), new Object()));
        assertFalse(session.canSend());
    }

    @Test public void versionlessMessagesSpeakTheNegotiatedVersion() throws Exception {
        BridgeSession<Object> session = new BridgeSession<>();
        assertTrue(session.accept(json("{\"op\":\"hello\"}"), new Object()));
        assertEquals(1, session.version());
        assertTrue(session.accept(json("{\"op\":\"start\"}"), new Object()));
        assertEquals(1, BridgeSession.versionOf(json("{\"op\":\"hello\"}"), true, 2));
        assertEquals(2, BridgeSession.versionOf(json("{\"op\":\"start\"}"), false, 2));
        assertEquals(2, BridgeSession.versionOf(json("{\"version\":2,\"op\":\"start\"}"), false, 1));
    }

    @Test public void negotiatesTheHighestSharedVersion() throws Exception {
        assertEquals(2, BridgeSession.negotiate(2, new JSONArray("[1,2]")));
        assertEquals(1, BridgeSession.negotiate(2, new JSONArray("[1]")));
        assertEquals(1, BridgeSession.negotiate(2, null));
        assertEquals(1, BridgeSession.negotiate(1, new JSONArray("[1,2]")));
    }

    @Test public void featuresAreCapped() throws Exception {
        assertEquals(Set.of("a", "b"), BridgeSession.features(new JSONArray("[\"a\",\"b\",\"\"]")));
        StringBuilder many = new StringBuilder("[");
        for (int index = 0; index < 40; index++) many.append(index == 0 ? "" : ",").append("\"f").append(index).append('"');
        assertEquals(32, BridgeSession.features(new JSONArray(many.append(']').toString())).size());
        assertTrue(BridgeSession.features(new JSONArray("[\"" + "x".repeat(33) + "\"]")).isEmpty());
        assertTrue(BridgeSession.features(null).isEmpty());
    }

    @Test public void featureCapMirrorsTheContract() throws Exception {
        File file = new File("../../src/shared/contracts/native-shell.ts");
        String source = new String(Files.readAllBytes(file.toPath()), java.nio.charset.StandardCharsets.UTF_8);
        Matcher match = Pattern.compile("MAX_BRIDGE_FEATURES = (\\d+)").matcher(source);
        assertTrue(match.find());
        assertEquals(Integer.parseInt(match.group(1)), BridgeSession.MAX_FEATURES);
    }
}
