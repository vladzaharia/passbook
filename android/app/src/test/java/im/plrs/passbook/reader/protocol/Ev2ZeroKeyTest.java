package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ReaderCardTest.Rig;
import java.io.IOException;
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

    /** The shared vectors in test/vectors/ev2-zero-key.json: Swift and Java must agree. */
    @Test public void everyVector() throws Exception {
        Path dir = Paths.get("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/ev2-zero-key.json"))) dir = dir.getParent();
        if (dir == null) throw new IOException("test/vectors/ev2-zero-key.json not found");
        JSONArray cases = new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/ev2-zero-key.json")), StandardCharsets.UTF_8)).getJSONArray("cases");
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

    @Test public void partTwoWithoutAChallengeIsNotJudged() throws Exception {
        byte[] rndB = seq(0), rndA = seq(0x40);
        Rig rig = new Rig(true);
        rig.arm(Intent.PROGRAM);
        rig.card.poll(true);
        rig.send("a1", "90AF000020" + hex(encrypt(ZERO, concat(rndA, rotl(rndB)))) + "00");
        assertFalse(rig.out.lastRefused);
        assertEquals(1, rig.slot.sent.size());
    }
}
