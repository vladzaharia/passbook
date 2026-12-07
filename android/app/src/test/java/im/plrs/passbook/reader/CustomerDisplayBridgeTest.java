package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public final class CustomerDisplayBridgeTest {
    private static final String[] LEVEL2 = {"liveCode", "partial", "direction", "progress", "until", "glyph", "mark", "route", "lane"};
    private static final String STATUS = "\"status\":\"accepted\",\"revision\":4";

    /** An ok view with every level-2 field a valid ok may carry. */
    private static JSONObject ok() throws Exception {
        return new JSONObject("{\"v\":1,\"ref\":\"r1\",\"at\":1,\"where\":\"Door\",\"screen\":\"ok\",\"band\":{\"headline\":\"Welcome\",\"sub\":null},\"greet\":null,"
            + "\"chips\":[],\"panel\":null,\"lines\":[],\"milestone\":null,\"test\":false,\"liveCode\":true,\"partial\":true,\"direction\":\"in\","
            + "\"progress\":{\"n\":3,\"goal\":10},\"until\":\"Good until 1:07 PM\",\"glyph\":\"check-circle\",\"mark\":\"" + "a".repeat(64) + "\",\"route\":\"ahead\",\"lane\":\"Lane 2\"}");
    }

    private static String msg(JSONObject view) throws Exception {
        return new JSONObject("{" + STATUS + "}").put("view", view).toString();
    }

    private static JSONObject view(String text) throws Exception { return new JSONObject(text).getJSONObject("view"); }

    private static boolean same(Object a, Object b) { return canon(a).equals(canon(b)); }

    /** Structural equality: the platform JSONObject has no similar(), and key order is not part of a message. */
    private static String canon(Object value) {
        if (value instanceof JSONObject o) {
            java.util.TreeMap<String, String> sorted = new java.util.TreeMap<>();
            for (java.util.Iterator<String> keys = o.keys(); keys.hasNext();) { String k = keys.next(); sorted.put(k, canon(o.opt(k))); }
            return sorted.toString();
        }
        if (value instanceof JSONArray array) {
            StringBuilder out = new StringBuilder("[");
            for (int i = 0; i < array.length(); i++) out.append(canon(array.opt(i))).append(',');
            return out.append(']').toString();
        }
        if (value instanceof Number n) return n.doubleValue() == Math.rint(n.doubleValue()) ? Long.toString(n.longValue()) : n.toString();
        return String.valueOf(value instanceof String s ? JSONObject.quote(s) : value);
    }

    @Test public void levelTwoAndAboveReturnTheRawTextUnchanged() throws Exception {
        String raw = msg(ok());
        assertEquals(raw, CustomerDisplayBridge.message(raw, 2));
        assertEquals(raw, CustomerDisplayBridge.message(raw, 9));
        String hold = msg(new JSONObject(ok().toString()).put("screen", "hold").put("glyph", "bell"));
        assertEquals(hold, CustomerDisplayBridge.message(hold, 2));
    }

    @Test public void olderPagesLoseEachLevelTwoFieldAndKeepTheRest() throws Exception {
        for (String key : LEVEL2) {
            JSONObject only = ok();
            for (String other : LEVEL2) if (!other.equals(key)) only.remove(other);
            if (key.equals("partial") || key.equals("glyph")) only.put("glyph", "check");
            JSONObject out = view(CustomerDisplayBridge.message(msg(only), null));
            assertFalse(key, out.has(key));
            assertEquals("ok", out.getString("screen"));
            assertEquals("r1", out.getString("ref"));
        }
        for (Integer level : new Integer[] {null, 1}) {
            JSONObject out = view(CustomerDisplayBridge.message(msg(ok()), level));
            for (String key : LEVEL2) assertFalse(key, out.has(key));
            assertEquals(1, out.getInt("v"));
        }
        assertFalse(new JSONObject(CustomerDisplayBridge.message(msg(ok()).replace("}", ",\"level\":2}"), 1)).has("level"));
    }

    @Test public void holdBecomesSeeDeskForOlderPagesOnly() throws Exception {
        JSONObject hold = new JSONObject(ok().toString()).put("screen", "hold").put("glyph", "bell");
        for (String key : new String[] {"liveCode", "partial", "progress", "until"}) hold.remove(key);
        assertEquals("see_desk", view(CustomerDisplayBridge.message(msg(hold), 1)).getString("screen"));
        assertEquals("hold", view(CustomerDisplayBridge.message(msg(hold), 2)).getString("screen"));
    }

    @Test public void anInvalidViewIsDroppedBelowLevelTwoAndKeptFromIt() throws Exception {
        for (JSONObject bad : new JSONObject[] {ok().put("future", "x"), ok().put("screen", "later"), ok().put("glyph", "desk"), ok().put("lane", "x".repeat(11)),
            ok().put("liveCode", false), ok().put("v", 2), ok().put("progress", new JSONObject("{\"n\":5,\"goal\":2}"))}) {
            assertFalse(bad.toString(), new JSONObject(CustomerDisplayBridge.message(msg(bad), 1)).has("view"));
            assertTrue(bad.toString(), new JSONObject(CustomerDisplayBridge.message(msg(bad), 2)).has("view"));
        }
        assertFalse(new JSONObject(CustomerDisplayBridge.message("{" + STATUS + ",\"view\":\"junk\"}", 1)).has("view"));
        assertTrue(new JSONObject(CustomerDisplayBridge.message("{" + STATUS + ",\"view\":null}", 1)).isNull("view"));
    }

    @Test public void downgradeDoesNotTouchItsInput() throws Exception {
        JSONObject in = ok().put("screen", "hold");
        CustomerDisplayBridge.downgrade(in);
        assertEquals("hold", in.getString("screen"));
        assertTrue(in.has("liveCode"));
    }

    @Test public void unknownMessageKeysStayAndNeverFailTheMessage() throws Exception {
        JSONObject out = new JSONObject(CustomerDisplayBridge.message("{" + STATUS + ",\"future\":{\"a\":1},\"screenInfo\":{\"liveCodeMark\":true}}", 1));
        assertEquals(1, out.getJSONObject("future").getInt("a"));
        assertTrue(out.getJSONObject("screenInfo").getBoolean("liveCodeMark"));
    }

    @Test public void invalidStatusRevisionBrandingOrSoundDropTheMessage() {
        String[] bad = {
            "{\"status\":\"nope\",\"revision\":1}", "{\"status\":\"ready\",\"revision\":-1}", "{\"status\":\"ready\",\"revision\":1.5}", "{\"status\":\"ready\"}",
            "{\"status\":\"ready\",\"revision\":1,\"sound\":\"yes\"}", "{\"status\":\"ready\",\"revision\":1,\"sound\":null}",
            "{\"status\":\"ready\",\"revision\":1,\"branding\":{\"name\":\"\"}}",
            "{\"status\":\"ready\",\"revision\":1,\"branding\":{\"name\":\"A\",\"accent\":null,\"logoSha\":null,\"extra\":1}}",
            "{\"status\":\"ready\",\"revision\":1,\"branding\":{\"name\":\"A\",\"accent\":\"red\",\"logoSha\":null}}",
            "[1]", "\"hi\"", "not json", "{\"status\":", "{\"status\":\"ready\",\"revision\":1} trailing"};
        for (String raw : bad) for (Integer level : new Integer[] {null, 2}) assertNull(raw, CustomerDisplayBridge.message(raw, level));
        assertNotNull(CustomerDisplayBridge.message("{\"status\":\"ready\",\"revision\":1,\"branding\":null,\"sound\":true}", 1));
        assertNotNull(CustomerDisplayBridge.message("{\"status\":\"ready\",\"revision\":1,\"branding\":{\"name\":\" A \",\"accent\":\"#00ff00\",\"logoSha\":\"" + "b".repeat(64) + "\"}}", 2));
    }

    @Test public void capIsExactly16384Bytes() {
        assertEquals(16384, CustomerDisplayBridge.MAX_BYTES);
        String head = "{\"status\":\"ready\",\"revision\":1,\"future\":\"";
        int room = CustomerDisplayBridge.MAX_BYTES - head.length() - 2;
        for (Integer level : new Integer[] {null, 2}) {
            assertNotNull(CustomerDisplayBridge.message(head + "x".repeat(room) + "\"}", level));
            assertNull(CustomerDisplayBridge.message(head + "x".repeat(room + 1) + "\"}", level));
            assertNull(CustomerDisplayBridge.message(head + "é".repeat(room / 2 + 1) + "\"}", level));
        }
        assertNotNull(CustomerDisplayBridge.message(head + "é".repeat(room / 2) + "\"}", 2));
        assertNull(CustomerDisplayBridge.message(null, 2));
    }

    @Test public void helloLevelIsAnIntegerOneToNine() {
        assertEquals(Integer.valueOf(2), CustomerDisplayBridge.helloLevel("{\"features\":[\"customerView\"],\"level\":2,\"more\":1}"));
        assertEquals(Integer.valueOf(2), CustomerDisplayBridge.helloLevel("{\"level\":2.0}"));
        assertEquals(Integer.valueOf(9), CustomerDisplayBridge.helloLevel("{\"level\":9}"));
        for (String bad : new String[] {"{\"level\":2.5}", "{\"level\":\"2\"}", "{\"level\":0}", "{\"level\":10}", "{\"level\":null}", "{\"level\":true}", "{}", "[2]", "level", "{\"level\":"}) {
            assertNull(bad, CustomerDisplayBridge.helloLevel(bad));
        }
    }

    @Test public void helloOverMaxHelloBytesIsIgnored() {
        String head = "{\"level\":2,\"pad\":\"";
        int room = CustomerDisplayBridge.MAX_HELLO_BYTES - head.length() - 2;
        assertEquals(Integer.valueOf(2), CustomerDisplayBridge.helloLevel(head + "x".repeat(room) + "\"}"));
        assertNull(CustomerDisplayBridge.helloLevel(head + "x".repeat(room + 1) + "\"}"));
    }

    @Test public void theHelloIsReadAndTheMessageChosenInOneScript() throws Exception {
        String raw = msg(ok());
        String script = CustomerDisplayBridge.deliverScript(raw);
        assertNotNull(script);
        assertEquals("one read, one delivery", 1, script.split("d\\.onmessage\\(", -1).length - 1);
        assertTrue(script.contains("d.hello_"));
        assertFalse(script.contains("d.hello,"));
        assertTrue("level 2 and up gets the raw text", script.contains("l>=2?" + JSONObject.quote(raw) + ":"));
        assertTrue("below gets the downgraded text", script.endsWith(":" + JSONObject.quote(CustomerDisplayBridge.message(raw, null)) + "});"));
        assertNull(CustomerDisplayBridge.deliverScript("{\"status\":\"nope\",\"revision\":1}"));
    }

    @Test public void displayMustBeAnObjectWhenPresent() throws Exception {
        String base = "\"status\":\"ready\",\"revision\":1";
        assertNotNull(CustomerDisplayBridge.message("{" + base + "}", 2));
        assertNotNull(CustomerDisplayBridge.message("{" + base + ",\"display\":{\"preset\":\"bogus\",\"x\":1}}", 1));
        for (String bad : new String[] {"null", "\"x\"", "[]", "[{}]", "1", "true"}) {
            assertNull(bad, CustomerDisplayBridge.message("{" + base + ",\"display\":" + bad + "}", 2));
            assertNull(bad, CustomerDisplayBridge.message("{" + base + ",\"display\":" + bad + "}", 1));
        }
    }

    @Test public void onlyStrictJsonIsAccepted() {
        String ok = "\"status\":\"ready\",\"revision\":1";
        assertNotNull(CustomerDisplayBridge.message(" {" + ok + "} ", 1));
        for (String bad : new String[] {"{'status':'ready','revision':1}", "{status:\"ready\",\"revision\":1}", "{" + ok + "} /* x */",
            "/* x */ {" + ok + "}", "{" + ok + ",}", "{" + ok + "}\u000b", "{\"status\":\"ready\",\"revision\":01}", "{\"status\":\"ready\",\"revision\":0x1}",
            "{\"status\":\"ready\",\"revision\":1,\"a\":\"\t\"}", "{" + ok + "} {}", "{" + ok + ";}", "{\"status\":\"ready\" \"revision\":1}"}) {
            assertNull(bad, CustomerDisplayBridge.message(bad, 2));
            assertNull(bad, CustomerDisplayBridge.message(bad, 1));
        }
        assertNull(CustomerDisplayBridge.helloLevel("{'level':2}"));
    }

    @Test public void trimMatchesJavaScript() {
        assertEquals("a", CustomerDisplayBridge.jsTrim("\u00a0\ufeff a \u2028\u3000"));
        assertEquals("\u001ca\u001c", CustomerDisplayBridge.jsTrim("\u001ca\u001c"));
        assertEquals("\u200ba", CustomerDisplayBridge.jsTrim("\u200ba"));
        String branding = ",\"branding\":{\"name\":\"\u00a0\",\"accent\":null,\"logoSha\":null}";
        assertNull("a name of only JS white space is empty", CustomerDisplayBridge.message("{\"status\":\"ready\",\"revision\":1" + branding + "}", 2));
        assertNotNull(CustomerDisplayBridge.message("{\"status\":\"ready\",\"revision\":1,\"branding\":{\"name\":\"\\u001c\",\"accent\":null,\"logoSha\":null}}", 2));
    }

    @Test public void laneIsNormalizedToNfcBeforeItsLengthIsCounted() throws Exception {
        String decomposed = "e\u0301".repeat(10);
        assertEquals(20, decomposed.length());
        assertNotNull("ten composed characters", CustomerDisplayBridge.message(msg(ok().put("lane", decomposed)), null));
        assertTrue(CustomerDisplayBridge.message(msg(ok().put("lane", decomposed)), null).contains("\"view\""));
        assertFalse(CustomerDisplayBridge.message(msg(ok().put("lane", "e\u0301".repeat(11))), null).contains("\"view\""));
    }

    @Test public void aLoneSurrogateCountsAsThreeBytes() {
        assertEquals(3, CustomerDisplayBridge.utf8Length("\ud800"));
        assertEquals(3, CustomerDisplayBridge.utf8Length("\udc00"));
        assertEquals(4, CustomerDisplayBridge.utf8Length("\ud83d\ude00"));
        assertEquals(6, CustomerDisplayBridge.utf8Length("\ud83d\ud83d"));
        String head = "{\"status\":\"ready\",\"revision\":1,\"x\":\"";
        String tail = "\"}";
        int room = CustomerDisplayBridge.MAX_BYTES - head.length() - tail.length();
        assertNotNull(CustomerDisplayBridge.message(head + "a".repeat(room - 3) + "\ud800" + tail, 2));
        assertNull(CustomerDisplayBridge.message(head + "a".repeat(room - 2) + "\ud800" + tail, 2));
    }

    @Test public void integersGoUpToTwoToTheFiftyThirdMinusOne() {
        assertNotNull(CustomerDisplayBridge.message("{\"status\":\"ready\",\"revision\":9007199254740991}", 2));
        assertNull(CustomerDisplayBridge.message("{\"status\":\"ready\",\"revision\":9007199254740992}", 2));
    }

    @Test public void theSharedVectorsAgree() throws Exception {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/customer-display-level2.json"))) dir = dir.getParent();
        JSONObject file = new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/customer-display-level2.json")), StandardCharsets.UTF_8));
        assertEquals(CustomerDisplayBridge.MAX_BYTES, file.getInt("maxBytes"));
        JSONArray icons = file.getJSONArray("icons");
        assertEquals("the icon list drifted from SCAN_ICONS", icons.length(), CustomerDisplayBridge.ICONS.size());
        for (int i = 0; i < icons.length(); i++) assertTrue(icons.getString(i), CustomerDisplayBridge.ICONS.contains(icons.getString(i)));
        JSONArray hellos = file.getJSONArray("hellos");
        assertTrue(hellos.length() >= 10);
        for (int i = 0; i < hellos.length(); i++) {
            JSONObject h = hellos.getJSONObject(i);
            Integer expected = h.isNull("level") ? null : h.getInt("level");
            assertEquals(h.getString("input"), expected, CustomerDisplayBridge.helloLevel(h.getString("input")));
        }
        JSONArray messages = file.getJSONArray("messages");
        assertTrue(messages.length() >= 50);
        for (int i = 0; i < messages.length(); i++) {
            JSONObject c = messages.getJSONObject(i);
            String name = c.getString("name");
            Integer level = c.isNull("level") ? null : c.getInt("level");
            String out = CustomerDisplayBridge.message(c.getString("input"), level);
            if (c.isNull("expected")) { assertNull(name, out); continue; }
            assertNotNull(name, out);
            assertTrue(name + "\nexpected " + c.get("expected") + "\nactual   " + out, same(c.get("expected"), new JSONObject(wellFormed(new JSONObject(out).toString()))));
        }
    }

    /** The shared vectors read a lone surrogate as U+FFFD (a Swift string cannot hold one); the shell keeps it, so compare alike. */
    private static String wellFormed(String text) {
        StringBuilder out = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (Character.isHighSurrogate(ch) && i + 1 < text.length() && Character.isLowSurrogate(text.charAt(i + 1))) {
                out.append(ch).append(text.charAt(++i));
            } else out.append(Character.isSurrogate(ch) ? '\uFFFD' : ch);
        }
        return out.toString();
    }

    @Test public void nestingUpToSixtyFourIsKeptAndDeeperIsDropped() {
        String head = "{\"status\":\"accepted\",\"revision\":4,\"x\":";
        assertNotNull(CustomerDisplayBridge.message(head + "[".repeat(64) + "]".repeat(64) + "}", 1));
        assertNull(CustomerDisplayBridge.message(head + "[".repeat(65) + "]".repeat(65) + "}", 1));
        assertNotNull(CustomerDisplayBridge.message(head + "[".repeat(63) + "1" + "]".repeat(63) + "}", 1));
        assertNull(CustomerDisplayBridge.message(head + "[".repeat(64) + "1" + "]".repeat(64) + "}", 1));
    }
}
