package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ReaderCardTest.Rig;
import im.plrs.passbook.reader.protocol.NdefReader;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** First keying of a factory NTAG 424: the zero-key AuthenticateEV2First is refused before part two reaches the card. */
public final class Ev2ZeroKeyTest {
    private static final byte[] ZERO = new byte[16];
    private static final byte[] OTHER = {1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16};

    private static byte[] seq(int from) {
        byte[] out = new byte[16];
        for (int i = 0; i < 16; i++) out[i] = (byte) (from + i);
        return out;
    }

    private static byte[] rotl(byte[] in) {
        byte[] out = new byte[16];
        for (int i = 0; i < 16; i++) out[i] = in[(i + 1) % 16];
        return out;
    }

    private static byte[] concat(byte[] a, byte[] b) {
        byte[] out = new byte[a.length + b.length];
        System.arraycopy(a, 0, out, 0, a.length);
        System.arraycopy(b, 0, out, a.length, b.length);
        return out;
    }

    private static byte[] encrypt(byte[] key, byte[] data) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/CBC/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(new byte[16]));
        return cipher.doFinal(data);
    }

    private static byte[] unhex(String hex) {
        int[] v = ApduAllowList.toBytes(hex);
        byte[] out = new byte[v.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) v[i];
        return out;
    }

    private static JSONObject vectors() throws Exception {
        Path dir = Paths.get("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/ev2-zero-key.json"))) dir = dir.getParent();
        if (dir == null) throw new IOException("test/vectors/ev2-zero-key.json not found");
        return new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/ev2-zero-key.json")), StandardCharsets.UTF_8));
    }

    /** The shared vectors in test/vectors/ev2-zero-key.json: Swift and Java must agree. */
    @Test public void everyVector() throws Exception {
        JSONArray cases = vectors().getJSONArray("cases");
        boolean zero = false, keyed = false;
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            boolean want = c.getBoolean("zeroKey");
            assertEquals(c.getString("name"), want, Ev2ZeroKey.matches(unhex(c.getString("challenge")), unhex(c.getString("part2"))));
            zero |= want; keyed |= !want;
        }
        assertTrue(zero && keyed);
        assertFalse(Ev2ZeroKey.matches(null, new byte[32]));
    }

    private static String hex(byte[] b) { return ApduAllowList.hex(b); }

    private static Rig armed(byte[] key, byte[] rndB) throws Exception {
        Rig rig = new Rig(true);
        rig.arm(Intent.PROGRAM);
        rig.card.poll(true);
        rig.slot.sent.clear();
        rig.slot.answers.put("9071000002000000", hex(encrypt(key, rndB)) + "91AF");
        return rig;
    }

    @Test public void theZeroKeyReplyIsRefusedAndTheSessionEnds() throws Exception {
        byte[] rndB = seq(0), rndA = seq(0x40);
        Rig rig = armed(ZERO, rndB);
        rig.send("a1", "9071000002000000");
        assertFalse(rig.out.lastRefused);
        assertEquals(1, rig.slot.sent.size());
        String part2 = "90AF000020" + hex(encrypt(ZERO, concat(rndA, rotl(rndB)))) + "00";
        rig.send("a2", part2);
        assertTrue(rig.out.lastRefused);
        assertEquals(1, rig.slot.sent.size());
        assertFalse(rig.card.open());
        assertEquals(1, rig.out.count("gone:"));
    }

    @Test public void aKeyedAuthenticationPasses() throws Exception {
        byte[] rndB = seq(0), rndA = seq(0x40);
        Rig rig = armed(OTHER, rndB);
        rig.send("a1", "9071000002000000");
        rig.send("a2", "90AF000020" + hex(encrypt(OTHER, concat(rndA, rotl(rndB)))) + "00");
        assertFalse(rig.out.lastRefused);
        assertEquals(2, rig.slot.sent.size());
        assertTrue(rig.card.open());
    }

    @Test public void partTwoWithoutAChallengeIsRefused() throws Exception {
        byte[] rndB = seq(0), rndA = seq(0x40);
        Rig rig = new Rig(true);
        rig.arm(Intent.PROGRAM);
        rig.card.poll(true);
        rig.slot.sent.clear();
        rig.send("a1", "90AF000020" + hex(encrypt(ZERO, concat(rndA, rotl(rndB)))) + "00");
        assertTrue(rig.out.lastRefused);
        assertEquals(0, rig.slot.sent.size());
    }

    @Test public void aNon16ByteAnswerToEitherAuthenticationStoresTheMarker() {
        String odd = "33".repeat(17) + "91AF";
        assertSame(Ev2ZeroKey.UNJUDGED, Ev2ZeroKey.challengeOf("9071000002000000", odd));
        assertSame(Ev2ZeroKey.UNJUDGED, Ev2ZeroKey.challengeOf("90AA0000010000", odd));
    }

    /** Steps grouped into apdu ops: a step with batch true joins the op before it. */
    private static List<List<JSONObject>> ops(JSONArray steps) throws Exception {
        List<List<JSONObject>> ops = new ArrayList<>();
        for (int i = 0; i < steps.length(); i++) {
            JSONObject step = steps.getJSONObject(i);
            if (!step.optBoolean("batch") || ops.isEmpty()) ops.add(new ArrayList<>());
            ops.get(ops.size() - 1).add(step);
        }
        return ops;
    }

    private static boolean sends(JSONObject step) throws Exception { return !step.getString("expect").equals("refused") && !step.getString("expect").equals("skipped"); }

    private static boolean refuses(List<JSONObject> op) throws Exception { return op.stream().anyMatch(step -> step.optString("expect").equals("refused")); }

    @Test public void framesDriveTheTagSession() throws Exception {
        JSONArray frames = vectors().getJSONArray("frames");
        assertTrue(frames.length() >= 8);
        for (int f = 0; f < frames.length(); f++) {
            JSONObject c = frames.getJSONObject(f);
            String name = c.getString("name");
            List<Boolean> refusals = new ArrayList<>();
            List<String> lost = new ArrayList<>();
            List<String> sent = new ArrayList<>();
            List<String> answers = new ArrayList<>();
            TagSession session = new TagSession(new TagSession.Out() {
                @Override public void tag(String opId, String sessionId, NdefReader.Tag tag) { }
                @Override public void apdu(String id, String s, List<String> r, boolean refused) { refusals.add(refused); }
                @Override public void lost(String s) { lost.add(s); }
                @Override public void reader(boolean on) { }
                @Override public void deadline(long atMs) { }
            }, () -> 5_000L, () -> "m1");
            assertTrue(name, session.start("s1", "program", "hold", 61_000L, false, 20_000, 1_000L));
            assertTrue(name, session.found(new NdefReader.Tag("04aabbcc", false, "a", null), apdu -> {
                if (ApduAllowList.hex(apdu).equals("9060000000")) return new byte[] {0x6D, 0};
                sent.add(ApduAllowList.hex(apdu));
                return unhex(answers.remove(0));
            }, "ntag213", 18));
            session.holdResult("m1", 2, new TagHold.Verdict(null, TagLock.NONE, 61_000L, null, null), 1_000L);
            for (List<JSONObject> op : ops(c.getJSONArray("steps"))) {
                int before = sent.size(), expected = 0;
                List<String> apdus = new ArrayList<>();
                for (JSONObject step : op) {
                    apdus.add(step.getString("apdu"));
                    if (sends(step)) { answers.add(step.getString("response")); expected++; }
                }
                session.apdus("a", "m1", apdus);
                assertEquals(name, expected, sent.size() - before);
                assertEquals(name, refuses(op), refusals.get(refusals.size() - 1));
                assertEquals(name, refuses(op) ? TagSession.State.IDLE : TagSession.State.HELD, session.state());
            }
        }
    }

    @Test public void framesDriveTheReaderCard() throws Exception {
        JSONArray frames = vectors().getJSONArray("frames");
        for (int f = 0; f < frames.length(); f++) {
            JSONObject c = frames.getJSONObject(f);
            String name = c.getString("name");
            Rig rig = new Rig(true);
            rig.arm(Intent.PROGRAM);
            rig.card.poll(true);
            for (List<JSONObject> op : ops(c.getJSONArray("steps"))) {
                int before = rig.slot.sent.size(), expected = 0;
                List<String> apdus = new ArrayList<>();
                for (JSONObject step : op) {
                    apdus.add(step.getString("apdu"));
                    if (sends(step)) { rig.slot.answers.put(step.getString("apdu"), step.getString("response")); expected++; }
                }
                rig.send("a", apdus.toArray(new String[0]));
                assertEquals(name, expected, rig.slot.sent.size() - before);
                assertEquals(name, refuses(op), rig.out.lastRefused);
                assertEquals(name, !refuses(op), rig.card.open());
            }
        }
    }
}
