package im.plrs.passbook.reader;

import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.NfcA;
import android.nfc.tech.NfcB;
import android.nfc.tech.NfcF;
import android.nfc.tech.NfcV;
import android.util.Log;
import im.plrs.passbook.reader.protocol.ApduAllowList;
import im.plrs.passbook.reader.protocol.NdefReader;
import im.plrs.passbook.reader.protocol.TagSession;
import java.io.IOException;

/** Opens a found tag for a {@link TagSession}: connects it, reads what the session reports, and closes it later. Blocking; call off the main thread. */
final class TagSessionIo {
    /** A connected tag. {@code link} is null when the tag has no ISO-DEP channel for APDUs. */
    static final class Held {
        final NdefReader.Tag info;
        final TagSession.Link link;
        final String chip;
        final Integer ccSize;
        private final IsoDep isoDep;
        private final NfcA nfcA;
        /** The platform tag, for the NDEF API of a write; null in tests. */
        final Tag tag;
        Held(NdefReader.Tag info, TagSession.Link link, String chip, Integer ccSize, IsoDep isoDep, NfcA nfcA) {
            this(info, link, chip, ccSize, isoDep, nfcA, null);
        }
        Held(NdefReader.Tag info, TagSession.Link link, String chip, Integer ccSize, IsoDep isoDep, NfcA nfcA, Tag tag) {
            this.info = info; this.link = link; this.chip = chip; this.ccSize = ccSize; this.isoDep = isoDep; this.nfcA = nfcA; this.tag = tag;
        }
        /** Type 2 frames over the connected {@code NfcA}; null for any other tag. */
        TagSession.Link type2() { return nfcA == null || !nfcA.isConnected() ? null : nfcA::transceive; }
        void close() {
            closeQuietly(isoDep == null ? null : isoDep::close);
            closeQuietly(nfcA == null ? null : nfcA::close);
        }
    }

    private TagSessionIo() {}

    interface Closer { void close() throws IOException; }

    /**
     * A tag that left or went stale throws {@code IOException}, or on API 33 and later {@code SecurityException}
     * ("Tag (ID: ...) is out of date") and {@code IllegalStateException}. None may escape, and only a code is logged:
     * the exception message carries the tag ID.
     */
    static boolean closeQuietly(Closer closer) {
        if (closer == null) return true;
        try { closer.close(); return true; }
        catch (IOException | RuntimeException exception) { Log.w("PassBook", "tag_session.close_failed"); return false; }
    }

    /**
     * @param readNdef read the first NDEF record (read sessions); program and write sessions skip it so the tag is left alone
     * @return null when the tag has nothing the contract can report (no ID and no NDEF)
     */
    static Held open(Tag tag, boolean readNdef) {
        byte[] id = tag.getId();
        IsoDep isoDep = IsoDep.get(tag);
        NfcA nfcA = NfcA.get(tag);
        boolean nfcV = NfcV.get(tag) != null, nfcF = NfcF.get(tag) != null;
        String tech = NdefReader.techName(isoDep != null, nfcA != null, NfcB.get(tag) != null, nfcV, nfcF);
        NdefReader.Ndef ndef = null;
        String chip = "unknown";
        Integer ccSize = null;
        TagSession.Link link = null;
        try {
            if (isoDep != null) {
                isoDep.setTimeout(2500);
                isoDep.connect();
                link = isoDep::transceive;
                if (readNdef) ndef = NdefReader.readType4(isoDep::transceive);
            } else if (nfcA != null && nfcA.getSak() == 0) {
                nfcA.setTimeout(1000);
                nfcA.connect();
                chip = type2Chip(nfcA);
                ccSize = type2CcSize(nfcA);
                if (readNdef) ndef = NdefReader.readType2(nfcA::transceive);
            }
        } catch (IOException | RuntimeException exception) {
            // A partial discovery cannot authorize a UID-only read or a write.
            Log.w("PassBook", "tag_session.open_failed");
            closeQuietly(isoDep == null ? null : isoDep::close);
            closeQuietly(nfcA == null ? null : nfcA::close);
            return null;
        }
        String uid = NdefReader.uidReportable(id) ? NfcController.canonicalUid(id, tech) : null;
        Held held = new Held(new NdefReader.Tag(uid, id != null && NdefReader.isRandomUid(id), tech, ndef,
            NdefReader.tagType(isoDep != null && ndef != null, nfcA == null ? -1 : nfcA.getSak(), nfcV, nfcF),
            ApduAllowList.chipName(chip), null, null, null), link, chip, ccSize, isoDep, nfcA, tag);
        if (uid == null && ndef == null) { held.close(); return null; }
        return held;
    }

    /** {@code GET_VERSION}; a tag that does not answer it is "unknown", which limits writes to the CC's data area. */
    private static String type2Chip(NfcA nfcA) {
        try {
            byte[] version = nfcA.transceive(new byte[] {0x60});
            return version != null && version.length == 8 ? ApduAllowList.chipFromVersion(ApduAllowList.hex(version)) : "unknown";
        } catch (IOException | RuntimeException exception) {
            return "unknown";
        }
    }

    /** CC byte 2 (page 3), the data area size in 8-byte units; null when the read fails. */
    private static Integer type2CcSize(NfcA nfcA) {
        try {
            byte[] page = nfcA.transceive(new byte[] {0x30, 3});
            return page != null && page.length >= 3 ? page[2] & 255 : null;
        } catch (IOException | RuntimeException exception) {
            return null;
        }
    }
}
