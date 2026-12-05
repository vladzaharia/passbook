package im.plrs.passbook.reader.protocol;

import java.security.GeneralSecurityException;
import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Detects first keying of a factory NTAG 424 / DESFire EV2: an AES authentication under the public all-zero key. The
 * card's challenge E(RndB) and the reader's reply E(RndA||RndB') are decrypted with the zero key; RndB' is RndB rotated
 * left by one byte only when the key was zero. Pure.
 */
public final class Ev2ZeroKey {
    private static final SecretKeySpec ZERO = new SecretKeySpec(new byte[16], "AES");

    private Ev2ZeroKey() {}

    /** True when {@code part2} (32 bytes, E(RndA||RndB')) answers {@code challenge} (16 bytes, E(RndB)) under the zero key. */
    public static boolean matches(byte[] challenge, byte[] part2) {
        if (challenge == null || challenge.length != 16 || part2 == null || part2.length != 32) return false;
        try {
            byte[] rndB = decrypt(challenge);
            byte[] reply = decrypt(part2);
            for (int i = 0; i < 16; i++) if (reply[16 + i] != rndB[(i + 1) % 16]) return false;
            return true;
        } catch (GeneralSecurityException unavailable) { return false; }
    }

    /** Stands for a part-one answer that is not 16 bytes (LRP): not decryptable here, so the next part two is refused. */
    public static final byte[] UNJUDGED = new byte[0];

    /**
     * True when {@code v} is AuthenticateEV2First part two (90 AF 00 00 20, 32 bytes, optional Le) answering the stored
     * {@code challenge}: a first keying under the zero key. Fails closed on {@link #UNJUDGED} and on a part two (P1 P2 00) with no challenge stored in this session.
     */
    public static boolean isZeroKeyReply(byte[] challenge, int[] v) {
        if (v == null || (v.length != 37 && v.length != 38) || v[0] != 0x90 || v[1] != 0xAF || v[4] != 0x20) return false;
        if (challenge == null) return v[2] == 0x00 && v[3] == 0x00;
        if (challenge == UNJUDGED) return true;
        byte[] part2 = new byte[32];
        for (int i = 0; i < 32; i++) part2[i] = (byte) v[5 + i];
        return matches(challenge, part2);
    }

    /**
     * What a {@code 90 71} (or {@code 90 AA}) answered {@code 91AF} leaves to judge: E(RndB) for a 16-byte answer;
     * {@link #UNJUDGED} for any other length after {@code 90 71}; null for every other exchange (the caller keeps what it had).
     */
    public static byte[] challengeOf(String apdu, String response) {
        int[] v = ApduAllowList.toBytes(apdu);
        if (v == null || v.length < 2 || v[0] != 0x90 || (v[1] != 0x71 && v[1] != 0xAA) || !response.endsWith("91AF")) return null;
        if (response.length() != 36) return v[1] == 0x71 ? UNJUDGED : null;
        int[] c = ApduAllowList.toBytes(response.substring(0, 32));
        byte[] out = new byte[c.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) c[i];
        return out;
    }

    private static byte[] decrypt(byte[] data) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/CBC/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, ZERO, new IvParameterSpec(new byte[16]));
        return cipher.doFinal(data);
    }
}
