package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.Test;

/** Card sessions on one external reader: lifecycle, the allow-list per intent, hold expiry, detach and dedupe. */
public final class ReaderCardTest {
    static final String ATR = "3B8F8001804F0CA0000003060300030000000068";
    static final String READER = "r-0000abcd";
    static final String UID = "04A1B2C3D4E580";

    static final class FakeSlot implements ReaderCard.Slot {
        final Map<String, String> answers = new HashMap<>();
        final List<String> sent = new ArrayList<>();
        int powerOns, powerOffs;
        IOException failNext;
        Runnable onTransmit = () -> { };
        @Override public byte[] powerOn() { powerOns++; return CcidTest.hex(ATR); }
        @Override public void powerOff() { powerOffs++; }
        @Override public boolean present() { return true; }
        @Override public byte[] transmit(byte[] apdu) throws IOException {
            onTransmit.run();
            if (failNext != null) { IOException failure = failNext; failNext = null; throw failure; }
            String hex = ApduAllowList.hex(apdu);
            sent.add(hex);
            return CcidTest.hex(answers.getOrDefault(hex, "9000"));
        }
    }

    static final class Events implements ReaderCard.Out {
        final List<String> log = new ArrayList<>();
        final List<Long> deadlines = new ArrayList<>();
        List<String> lastResponses;
        boolean lastRefused;
        String lastCode;
        final List<String> holdFailures = new ArrayList<>();
        int changes;
        @Override public void card(String session, String atr) { log.add("card:" + session + ":" + atr); }
        @Override public void cardGone(String session) { log.add("gone:" + session); }
        @Override public void apdu(String id, String session, List<String> responses, boolean refused, String code) {
            log.add("apdu:" + id); lastResponses = responses; lastRefused = refused; lastCode = code;
        }
        @Override public void holdFailed(String session, String code) { holdFailures.add(code); }
        @Override public void changed() { changes++; }
        @Override public void deadline(long atMs) { deadlines.add(atMs); }
        long count(String prefix) { return log.stream().filter(e -> e.startsWith(prefix)).count(); }
    }

    static final class Rig {
        final FakeSlot slot = new FakeSlot();
        final Events out = new Events();
        final ReaderArms arms = new ReaderArms();
        long mono = 0;
        long wall = 1_000_000;
        int next;
        final ReaderCard card;
        /** What the hold fetch answers: a verified hold unless a test says otherwise. */
        TagHold.Verdict verdict = new TagHold.Verdict(null, TagLock.NONE, wall + 60_000, null, null);
        final List<String> fetched = new ArrayList<>();
        Rig(boolean passThrough) {
            card = new ReaderCard(READER, slot, out, () -> mono, () -> "s" + (++next), arms, passThrough);
            slot.answers.put("FFCA000000", UID + "9000");
            card.holds(new ReaderCard.Holds() {
                @Override public TagHold.Verdict verify(String holdId, String intent, String uid) { fetched.add(holdId + ":" + intent + ":" + uid); return verdict; }
                @Override public long wall() { return wall; }
            });
        }
        void arm(Intent intent) { assertTrue(arms.arm(READER, intent, "hold-1", wall + 60_000, wall, mono).ok()); }
        void send(String id, String... apdus) { card.apdus(id, "s" + next, List.of(apdus)); }
    }

    @Test public void aCardHeldStillIsOneSession() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.card.poll(true);
        rig.card.poll(true);
        assertEquals(1, rig.out.count("card:"));
        assertEquals("card:s1:" + ATR, rig.out.log.get(0));
        assertEquals(1, rig.slot.powerOns);
        assertTrue(rig.card.open());
        assertEquals(READER, rig.arms.active());
    }

    @Test public void readsRelayAndStopAtTheFirstBadStatus() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.slot.answers.put("00B0000010", "6A82");
        rig.send("a1", "FFCA000000", "00B0000010", "FFCA010000");
        assertEquals(List.of("FFCA000000", "00B0000010"), rig.slot.sent);
        assertEquals(List.of(UID + "9000", "6A82"), rig.out.lastResponses);
        assertFalse(rig.out.lastRefused);
    }

    @Test public void aWriteIsRefusedWithoutAnArm() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.send("a1", "FFD600040401020304");
        assertTrue(rig.out.lastRefused);
        assertTrue(rig.out.lastResponses.isEmpty());
        assertTrue(rig.slot.sent.isEmpty());
    }

    @Test public void aWriteIsRelayedWhileArmedAndRefusedAfterTheHoldExpires() {
        Rig rig = new Rig(true);
        rig.slot.answers.put("FF00000001" + "60", "0004040201000F039000");
        rig.slot.answers.put("FFB0000304", "E110120F9000");
        rig.arm(Intent.WRITE);
        rig.card.poll(true);
        rig.send("a1", "FFD600040401020304");
        assertFalse(rig.out.lastRefused);
        assertTrue(rig.slot.sent.contains("FFD600040401020304"));
        int before = rig.slot.sent.size();
        rig.mono += 60_000;
        rig.send("a2", "FFD600040401020304");
        assertTrue(rig.out.lastRefused);
        assertEquals(before, rig.slot.sent.size());
        rig.send("a3", "FFCA000000");
        assertFalse("reads still work after the hold", rig.out.lastRefused);
    }

    @Test public void theShellNamesTheChipItselfBeforeAWrite() {
        Rig rig = new Rig(true);
        rig.slot.answers.put("FF00000001" + "60", "0004040201000F039000");
        rig.slot.answers.put("FFB0000304", "E110120F9000");
        rig.arm(Intent.WRITE);
        rig.card.poll(true);
        rig.send("a1", "FFD600040401020304");
        assertEquals("FFCA000000", rig.slot.sent.get(0));
        assertEquals("FFCA000000", rig.slot.sent.get(1));
        assertEquals("FF0000000160", rig.slot.sent.get(2));
        assertEquals("FFB0000304", rig.slot.sent.get(3));
        assertEquals("FFD600040401020304", rig.slot.sent.get(4));
        // NTAG213: page 0x2A is its CFG1 (userLast 0x27 + 3); an ACCESS byte with PROT set and no lock flag is refused.
        rig.send("a2", "FFD6002A04800000FF");
        assertTrue(rig.out.lastRefused);
        // Page 0x2C (userLast + 5) is PACK: a password write needs the lock grant, which a write arm never has.
        rig.send("a3", "FFD6002C04AABB0000");
        assertTrue(rig.out.lastRefused);
    }

    @Test public void thePassThroughProbeIsSkippedWhenFirmwareLacksIt() {
        Rig rig = new Rig(false);
        rig.slot.answers.put("FFB0000304", "E110120F9000");
        rig.arm(Intent.WRITE);
        rig.card.poll(true);
        rig.send("a1", "FFD600040401020304");
        assertFalse(rig.slot.sent.contains("FF0000000160"));
        assertTrue(rig.slot.sent.contains("FFD600040401020304"));
    }

    @Test public void thePageThreeFormatIsOnlyWrittenOnABlankPage() {
        Rig blank = new Rig(true);
        blank.slot.answers.put("FF0000000160", "0004030101000B039000");
        blank.slot.answers.put("FFB0000304", "000000009000");
        blank.arm(Intent.WRITE);
        blank.card.poll(true);
        blank.send("a1", "FFD600030400000000");
        assertFalse("not the format CC", !blank.out.lastRefused);
        blank.send("a2", "FFD60003 04E1100600".replace(" ", ""));
        assertFalse(blank.out.lastRefused);
        blank.send("a3", "FFD60003 04E1100600".replace(" ", ""));
        assertTrue("page 3 is one-time programmable", blank.out.lastRefused);

        Rig formatted = new Rig(true);
        formatted.slot.answers.put("FF0000000160", "0004030101000B039000");
        formatted.slot.answers.put("FFB0000304", "E1100600" + "9000");
        formatted.arm(Intent.WRITE);
        formatted.card.poll(true);
        formatted.send("b1", "FFD60003 04E1100600".replace(" ", ""));
        assertTrue(formatted.out.lastRefused);
    }

    @Test public void programNeedsItsOwnArmAndEndsWithTheCardSession() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.send("a1", "9071000000");
        assertTrue("program frames are refused under read", rig.out.lastRefused);
        rig.arm(Intent.PROGRAM);
        rig.send("a1b", "9071000000");
        assertTrue("an arm no verified hold backs is read", rig.out.lastRefused);
        rig.card.checkHold("s1");
        rig.send("a2", "9071000000");
        assertFalse(rig.out.lastRefused);
        assertEquals(List.of("FFCA000000", "FFCA000000", "9071000000"), rig.slot.sent);
        rig.card.done("s1");
        assertEquals(Intent.READ, rig.arms.intent(READER, rig.mono));
    }

    @Test public void escapesAndKeyLoadsAreNeverRelayed() {
        Rig rig = new Rig(true);
        rig.arm(Intent.PROGRAM);
        rig.card.poll(true);
        for (String apdu : new String[] {"FF82000006FFFFFFFFFFFF", "FF8600000501000160", "FFD6000004" + "00000000"}) {
            rig.send("x", apdu);
            if (apdu.startsWith("FFD6")) continue;
            assertTrue(apdu, rig.out.lastRefused);
        }
        assertFalse(rig.slot.sent.contains("FF82000006FFFFFFFFFFFF"));
    }

    @Test public void doneWaitsForRemovalBeforeTheNextSession() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.card.done("s1");
        assertEquals(1, rig.slot.powerOffs);
        assertFalse(rig.card.open());
        rig.card.poll(true);
        assertEquals(1, rig.out.count("card:"));
        rig.card.poll(false);
        assertEquals("done is not a card leaving", 0, rig.out.count("gone:"));
        rig.card.poll(true);
        assertEquals(2, rig.out.count("card:"));
    }

    @Test public void doneForAnotherSessionIsIgnored() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.card.done("s9");
        assertTrue(rig.card.open());
    }

    @Test public void theCardLeavingEndsTheSessionOnce() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.card.poll(false);
        rig.card.poll(false);
        assertEquals(1, rig.out.count("gone:s1"));
        rig.send("late", "FFCA000000");
        assertTrue(rig.out.lastRefused);
    }

    @Test public void tenSecondsWithoutAPageMessageEndsTheSession() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        long first = rig.out.deadlines.get(0);
        assertEquals(ReaderCard.SESSION_MS, first);
        rig.mono = 6_000;
        rig.send("a1", "FFCA000000");
        rig.mono = 10_500;
        rig.card.expire();
        assertTrue("the last message pushed the deadline out", rig.card.open());
        rig.mono = 16_000;
        rig.card.expire();
        assertFalse(rig.card.open());
        assertEquals(1, rig.out.count("gone:s1"));
        assertEquals(1, rig.slot.powerOffs);
        rig.card.poll(true);
        assertEquals("waits for removal", 1, rig.out.count("card:"));
    }

    @Test public void detachMidTransferEndsTheCardCleanly() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.slot.onTransmit = rig.card::detach;
        rig.slot.failNext = new IOException("usb gone");
        rig.send("a1", "FFCA000000", "FFCA010000");
        assertEquals(1, rig.out.count("gone:s1"));
        assertEquals(1, rig.out.count("apdu:"));
        assertEquals("READER_DISCONNECTED", rig.out.lastCode);
        assertFalse(rig.card.open());
        rig.card.poll(true);
        assertEquals("a detached reader opens nothing", 1, rig.out.count("card:"));
    }

    @Test public void detachBetweenExchangesStopsTheRelay() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.slot.onTransmit = rig.card::detach;
        rig.send("a1", "FFCA000000", "FFCA010000");
        assertEquals(1, rig.slot.sent.size());
        assertEquals("READER_DISCONNECTED", rig.out.lastCode);
        assertEquals(1, rig.out.count("apdu:"));
        assertEquals(1, rig.out.count("gone:s1"));
    }

    @Test public void detachWithNoCardIsQuiet() {
        Rig rig = new Rig(true);
        rig.card.detach();
        rig.card.detach();
        assertEquals(0, rig.out.count("gone:"));
    }

    @Test public void aCardLostMidExchangeSendsCardLostOnce() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.slot.failNext = new CcidSlot.NoCardException();
        rig.send("a1", "FFCA000000");
        assertEquals("CARD_LOST", rig.out.lastCode);
        assertEquals(1, rig.out.count("gone:s1"));
        rig.card.poll(false);
        assertEquals(1, rig.out.count("gone:s1"));
    }

    @Test public void everyApduOpGetsExactlyOneReply() {
        Rig rig = new Rig(true);
        rig.card.apdus("a1", "nope", List.of("FFCA000000"));
        assertEquals(1, rig.out.count("apdu:"));
        assertTrue(rig.out.lastRefused);
        rig.card.poll(true);
        rig.card.apdus("a2", "other", List.of("FFCA000000"));
        assertEquals(2, rig.out.count("apdu:"));
        assertTrue(rig.out.lastRefused);
        rig.card.apdus("a3", "s1", List.of("zz"));
        assertEquals(3, rig.out.count("apdu:"));
        assertTrue(rig.out.lastRefused);
    }

    @Test public void aReconnectWithTheSameCardPresentIsNotReadAgain() {
        Rig rig = new Rig(true);
        rig.card.skipRecent(ATR, 2_000);
        rig.mono = 500;
        rig.card.poll(true);
        assertEquals(0, rig.out.count("card:"));
        rig.card.poll(true);
        assertEquals(0, rig.out.count("card:"));
        rig.card.poll(false);
        rig.card.poll(true);
        assertEquals("removal then the same card reads again", 1, rig.out.count("card:"));
    }

    @Test public void aDifferentCardOrALateOneAfterAReconnectIsRead() {
        Rig other = new Rig(true);
        other.card.skipRecent("3B00", 2_000);
        other.card.poll(true);
        assertEquals(1, other.out.count("card:"));
        Rig late = new Rig(true);
        late.card.skipRecent(ATR, 2_000);
        late.mono = 2_000;
        late.card.poll(true);
        assertEquals(1, late.out.count("card:"));
    }

    @Test public void cancelEndsQuietlyAndPowersOff() {
        Rig rig = new Rig(true);
        rig.card.poll(true);
        rig.card.cancel();
        assertEquals(0, rig.out.count("gone:"));
        assertEquals(1, rig.slot.powerOffs);
        assertFalse(rig.card.open());
    }
}
