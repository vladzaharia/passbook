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

    private static byte[] decrypt(byte[] data) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/CBC/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, ZERO, new IvParameterSpec(new byte[16]));
        return cipher.doFinal(data);
    }
}
