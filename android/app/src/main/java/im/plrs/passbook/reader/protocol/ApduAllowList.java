package im.plrs.passbook.reader.protocol;

import java.util.Locale;
import java.util.Map;

/**
 * The APDU allow-list the shell enforces whatever the page asks, copied from {@code reader-bridge.ts},
 * {@code reader-allow-write.ts} and {@code reader-allow-type4.ts}. {@code test/vectors/reader-allow-list.json} is
 * the shared answer key: change this only together with the TypeScript matcher. Pure and stateless apart from the
 * {@link Gate} the caller threads through a card session.
 */
public final class ApduAllowList {
    public enum Intent {
        READ, WRITE, PROGRAM;
        public static Intent of(String name) {
            return switch (name == null ? "" : name) {
                case "read" -> READ;
                case "write" -> WRITE;
                case "program" -> PROGRAM;
                default -> null;
            };
        }
    }

    /** What the native layer passes in besides the APDU. {@code chip} is "unknown" when it could not name one. */
    public record Options(boolean passThrough, String chip, Integer ccSize, TagLock lock, Gate type4, boolean versionPending) {
        public Options(boolean passThrough, String chip, Integer ccSize, TagLock lock, Gate type4) { this(passThrough, chip, ccSize, lock, type4, false); }
        public static Options of(boolean passThrough) { return new Options(passThrough, "unknown", null, TagLock.NONE, null); }
    }

    /** The Type 4 gate: one per card session, replaced after every exchange by {@link #observe}. */
    public record Gate(boolean aid, int selected, Cc cc, boolean secure) {
        public static final int NONE = 0, CC = 1, NDEF = 2;
        public record Cc(int mlc, int fileId, int max, int write) {}
        /** Secure until {@link #probe} cleared the card, so a gate that never saw the probe refuses every Type 4 write. */
        public static Gate fresh() { return new Gate(false, NONE, null, true); }
        Gate reset() { return new Gate(false, NONE, null, secure); }
    }

    /**
     * The gate after the card start {@code GetVersion} ({@code 90 60 00 00 00}); {@code resp} is the answer with its status
     * word, or empty when the exchange failed or timed out. Vendor 04 (any NXP DESFire family type), any answer whose SW1 is 91 except a 9-byte version frame ending AF, or no usable answer is
     * secure; any other answer clears it.
     */
    public static Gate probe(Gate g, String resp) {
        int[] r = toBytes(resp);
        boolean secure = r == null || r.length < 2 || (r.length >= 3 && r[0] == 0x04) || (r[r.length - 2] == 0x91 && !(r.length == 9 && r[8] == 0xaf));
        return new Gate(g.aid(), g.selected(), g.cc(), secure);
    }

    private record Row(int userLast, int lock, int[] dynLock, int format, int cfg0, int cfg1, int pwd, int pack) {
        boolean hasCfg() { return cfg0 >= 0; }
    }

    /** Read (page), fast read (start, end), get version, read signature (address): command byte to its Lc. */
    private static final Map<Integer, Integer> PASS_THROUGH_LC = Map.of(48, 2, 58, 3, 96, 1, 60, 2);
    private static final int[] PROGRAM_NATIVE_INS = {0x71, 0xaf, 0x60, 0x64, 0xf5, 0x5f, 0xc4, 0x8d, 0x3c};
    private static final Map<String, Row> CHIPS = Map.of(
        "ntag213", ntag(0x27, new int[] {0xff, 0x0f, 0x3f}, -1),
        "ntag215", ntag(0x81, new int[] {0xff, 0x00, 0x0f}, -1),
        "ntag216", ntag(0xe1, new int[] {0xff, 0x3f, 0x7f}, -1),
        "mf0ul11", new Row(0x0f, -1, null, 0x06, 0x10, 0x11, 0x12, 0x13),
        "mf0ul21", ntag(0x23, new int[] {0xff, 0x03, 0x1f}, 0x10),
        "mf0ulc", new Row(0x27, 0x28, new int[] {0xff, 0xff, 0x00}, 0x12, -1, -1, -1, -1));
    static final String NDEF_AID = "D2760000850101";
    private static final int CC_FILE = 0xe103;
    /** {@code write} and {@code program} windows: not past, and no more than five minutes ahead. */
    public static final long PROGRAM_MAX_AHEAD_MS = 5 * 60_000L;

    private ApduAllowList() {}

    private static Row ntag(int userLast, int[] dynLock, int format) {
        return new Row(userLast, userLast + 1, dynLock, format, userLast + 2, userLast + 3, userLast + 4, userLast + 5);
    }

    public static boolean programArmWindowOk(long expiresAt, long nowMs) {
        return expiresAt > nowMs && expiresAt - nowMs <= PROGRAM_MAX_AHEAD_MS;
    }

    /** ASCII hex digits only, like the TypeScript {@code [0-9a-fA-F]}; {@code Character.digit} also takes fullwidth digits. */
    private static int digit(char c) {
        if (c >= '0' && c <= '9') return c - '0';
        int lower = c | 0x20;
        return c < 128 && lower >= 'a' && lower <= 'f' ? lower - 'a' + 10 : -1;
    }

    /** Null when the string is not even-length hex of at most 520 characters. */
    public static int[] toBytes(String hex) {
        if (hex == null || hex.isEmpty() || hex.length() > 520 || hex.length() % 2 != 0) return null;
        int[] out = new int[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int high = digit(hex.charAt(2 * i)), low = digit(hex.charAt(2 * i + 1));
            if (high < 0 || low < 0) return null;
            out[i] = high << 4 | low;
        }
        return out;
    }

    public static String hex(byte[] bytes) { return NdefReader.hex(bytes).toUpperCase(Locale.ROOT); }

    /** {@code GET_VERSION} answer (8 bytes, hex, no status word) to a chip name, "unknown" when not recognised. */
    public static String chipFromVersion(String hex) {
        String v = hex == null ? "" : hex.toUpperCase(Locale.ROOT);
        if (v.length() != 16 || !v.startsWith("0004") || !v.endsWith("03")) return "unknown";
        String kind = v.substring(4, 8), size = v.substring(12, 14);
        if (kind.equals("0402")) return switch (size) { case "0F" -> "ntag213"; case "11" -> "ntag215"; case "13" -> "ntag216"; default -> "unknown"; };
        if (kind.equals("0301")) return switch (size) { case "0B" -> "mf0ul11"; case "0E" -> "mf0ul21"; default -> "unknown"; };
        return "unknown";
    }

    /** The product name for {@code TagRead.chip}; null for "unknown". */
    public static String chipName(String chip) { return CHIPS.containsKey(chip) ? chip.toUpperCase(Locale.ROOT) : null; }

    /** An ISO 15693 UID in the contract's order (MSB-first), upper case; other techs are only upper-cased. */
    public static String canonicalTagUid(String uid, String tech, String order) {
        String u = uid.toUpperCase(Locale.ROOT);
        if (!tech.equals("v") || order.equals("msb")) return u;
        StringBuilder out = new StringBuilder();
        for (int i = u.length() - 2; i >= 0; i -= 2) out.append(u, i, i + 2);
        return out.toString();
    }

    /**
     * The ID as the bridge carries it, from {@code Tag.getId()}. Android gives an ISO 15693 ID LSB-first: it is reversed
     * to MSB-first and must then start {@code E0}, else null (no uid is sent). Other techs keep the platform's order, lower case.
     */
    public static String nativeUid(String hexFromGetId, String tech) {
        if (!tech.equals("v")) return hexFromGetId;
        String msb = canonicalTagUid(hexFromGetId, tech, "lsb");
        return msb.length() == 16 && msb.startsWith("E0") ? msb : null;
    }

    // Type 2

    static boolean type2PageOk(String chip, Integer ccSize, int page, int[] data, TagLock lock) {
        boolean pw = lock != TagLock.NONE;
        boolean perm = lock == TagLock.PERMANENT;
        Row row = CHIPS.get(chip);
        int userLast = row != null ? row.userLast : ccSize == null ? 3 : Math.min(0x27, 3 + ccSize * 2);
        if (page >= 4 && page <= userLast) return true;
        if (row == null) return false;
        if (page == row.lock) {
            if (!perm || row.dynLock == null || data[3] != 0) return false;
            for (int i = 0; i < 3; i++) if ((data[i] & ~row.dynLock[i]) != 0) return false;
            return true;
        }
        if (page == 2) return perm && data[0] == 0 && data[1] == 0 && data[2] == 0xff && data[3] == 0xff;
        if (page == 3) {
            if (perm && data[0] == 0 && data[1] == 0 && data[2] == 0 && data[3] == 15) return true;
            return row.format >= 0 && data[0] == 0xe1 && data[1] == 0x10 && data[2] == row.format && data[3] == 0;
        }
        if (row.hasCfg() && page == row.cfg0) return pw && data[3] >= 4;
        if (row.hasCfg() && page == row.cfg1) {
            int access = data[0];
            return pw && (access & 0x80) == 0 && (access & 0x07) == 0 && (perm || (access & 0x40) == 0);
        }
        return pw && row.hasCfg() && (page == row.pwd || page == row.pack);
    }

    /** One Type 2 write command (command byte first): {@code A2 page d0..d3} or {@code 1B pwd0..pwd3}. */
    static boolean type2WriteOk(int[] cmd, String chip, Integer ccSize, TagLock lock) {
        if (cmd.length == 0) return false;
        int want = cmd[0] == 0xa2 ? 6 : cmd[0] == 0x1b ? 5 : -1;
        if (want < 0 || cmd.length != want) return false;
        if (cmd[0] == 0x1b) return lock != TagLock.NONE && !chip.equals("unknown") && !chip.equals("mf0ulc");
        return type2PageOk(chip, ccSize, cmd[1], slice(cmd, 2), lock);
    }

    private static boolean pageUpdateOk(int[] b, String chip, Integer ccSize, TagLock lock) {
        return b.length == 9 && b[2] == 0 && b[4] == 4 && type2PageOk(chip, ccSize, b[3], slice(b, 5), lock);
    }

    private static boolean fastReadOk(int[] cmd) {
        return cmd.length == 3 && cmd[2] >= cmd[1] && cmd[2] - cmd[1] <= 63;
    }

    /** Raw Type 2 frames for the built-in {@code tagCommand} op: the {@code read} commands plus the {@code write} ones. */
    public static boolean isType2FrameAllowed(String hex, String chip, Integer ccSize, TagLock lock) {
        int[] b = toBytes(hex);
        if (b == null) return false;
        Integer want = PASS_THROUGH_LC.get(b[0]);
        if (want != null && want == b.length) return b[0] != 0x3a || fastReadOk(b);
        return type2WriteOk(b, chip, ccSize, lock);
    }

    // Type 4

    private static int word(int[] b, int i) { return (b[i] << 8) | b[i + 1]; }

    private static Gate.Cc parseCc(int[] b) {
        if (b.length < 15 || b[7] != 0x04 || b[8] != 0x06) return null;
        return new Gate.Cc(word(b, 5), word(b, 9), word(b, 11), b[14]);
    }

    /** The gate after one exchange; {@code resp} is the card's answer with its status word. */
    public static Gate observe(Gate g, String apdu, String resp) {
        int[] a = toBytes(apdu), r = toBytes(resp);
        if (a == null || a.length < 4) return g;
        boolean ok = r != null && r.length >= 2 && word(r, r.length - 2) == 0x9000;
        int cla = a[0], ins = a[1], p1 = a[2];
        if (cla != 0x00 || (ins != 0xa4 && ins != 0xb0 && ins != 0xd6)) return g;
        if (ins == 0xb0) {
            if (!ok || (p1 & 0x80) != 0) return g.reset();
            if (g.selected() == Gate.CC && p1 == 0 && a[3] == 0) {
                Gate.Cc parsed = parseCc(slice(r, 0, r.length - 2));
                return new Gate(g.aid(), g.selected(), parsed != null ? parsed : g.cc(), g.secure());
            }
            return g;
        }
        if (!ok || ins == 0xd6) return ok ? g : g.reset();
        int lc = a.length > 4 ? a[4] : 0;
        int[] data = slice(a, Math.min(5, a.length), Math.min(5 + lc, a.length));
        StringBuilder hexData = new StringBuilder();
        for (int x : data) hexData.append(String.format("%02X", x));
        if (p1 == 0x04 && hexData.toString().equals(NDEF_AID)) return new Gate(true, Gate.NONE, null, g.secure());
        if (p1 == 0x00 && g.aid() && data.length == 2) {
            int id = word(data, 0);
            if (id == CC_FILE) return new Gate(g.aid(), Gate.CC, g.cc(), g.secure());
            if (g.cc() != null && id == g.cc().fileId()) return new Gate(g.aid(), Gate.NDEF, g.cc(), g.secure());
        }
        return g.reset();
    }

    private static boolean type4WriteOk(Gate g, int[] b) {
        if (g.secure() || b[0] != 0x00 || b[1] != 0xd6 || g.selected() != Gate.NDEF || g.cc() == null || g.cc().write() != 0) return false;
        int p1 = b[2], p2 = b[3];
        if ((p1 & 0x80) != 0 || b.length < 5 || b[4] == 0 || b.length != 5 + b[4]) return false;
        int lc = b[4];
        return lc <= g.cc().mlc() && ((p1 << 8) | p2) + lc <= g.cc().max();
    }

    // The matcher

    /** {@code [Lc data] [Le]} after a 4-byte header: empty, Le only, or Lc plus data with an optional Le. */
    private static boolean bodyWellFormed(int[] b) {
        int rest = b.length - 4;
        if (rest <= 1) return true;
        int lc = b[4];
        return rest == 1 + lc || rest == 2 + lc;
    }

    /** The keyless native frames of {@code reader-allow-key.ts} (G-8): GetVersion, its continuation while {@code versionPending}, and Read_Sig address 00. */
    static boolean keylessReadOk(String hex, boolean versionPending) {
        String h = hex.toUpperCase(Locale.ROOT);
        return h.equals("9060000000") || h.equals("903C0000010000") || (h.equals("90AF000000") && versionPending);
    }

    public static boolean isApduAllowed(String hex, Intent intent, Options options) {
        int[] b = toBytes(hex);
        if (b == null || b.length < 4 || intent == null) return false;
        int cla = b[0], ins = b[1], p1 = b[2], p2 = b[3];
        String chip = options.chip() == null ? "unknown" : options.chip();
        if (cla == 0xff) {
            if (ins == 0xca) return b.length == 5 && p2 == 0 && b[4] == 0 && (p1 == 0 || p1 == 1);
            if (ins == 0xb0) return b.length == 5 && p1 == 0;
            if (ins == 0x00 && p1 == 0 && p2 == 0 && options.passThrough()) {
                if (b.length < 5) return false;
                Integer want = b.length > 5 ? PASS_THROUGH_LC.get(b[5]) : null;
                if (want != null && b[4] == want && b.length == 5 + want) return b[5] != 0x3a || fastReadOk(slice(b, 5));
                return intent == Intent.WRITE && b[4] == b.length - 5 && type2WriteOk(slice(b, 5), chip, options.ccSize(), options.lock());
            }
            return intent == Intent.WRITE && ins == 0xd6 && pageUpdateOk(b, chip, options.ccSize(), options.lock());
        }
        if (cla == 0x00) {
            if (intent == Intent.WRITE && ins == 0xd6) return options.type4() != null && type4WriteOk(options.type4(), b);
            return (ins == 0xa4 || ins == 0xb0) && bodyWellFormed(b);
        }
        if (intent == Intent.READ && cla == 0x90) return keylessReadOk(hex, options.versionPending());
        if (intent == Intent.PROGRAM && cla == 0x90 && p1 == 0 && p2 == 0) {
            for (int allowed : PROGRAM_NATIVE_INS) if (allowed == ins) return bodyWellFormed(b);
        }
        return false;
    }

    private static int[] slice(int[] b, int from) { return slice(b, from, b.length); }
    private static int[] slice(int[] b, int from, int to) {
        int[] out = new int[Math.max(0, to - from)];
        System.arraycopy(b, from, out, 0, out.length);
        return out;
    }
}
