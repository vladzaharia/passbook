package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Every case of test/vectors/ev2-zero-key-lift.json through the real TagSession and ReaderCard machines. */
public final class ZeroKeyLiftVectorsTest {
    private static JSONObject vectors() throws Exception {
        Path dir = Paths.get("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/ev2-zero-key-lift.json"))) dir = dir.getParent();
        if (dir == null) throw new IOException("test/vectors/ev2-zero-key-lift.json not found");
        return new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/ev2-zero-key-lift.json")), StandardCharsets.UTF_8));
    }

    private static byte[] unhex(String hex) {
        int[] v = ApduAllowList.toBytes(hex);
        byte[] out = new byte[v.length];
        for (int i = 0; i < out.length; i++) out[i] = (byte) v[i];
        return out;
    }

    /** What one machine did with one frame. */
    private static final class Seen {
        boolean refused;
        String code;
        boolean holdOk;
        boolean ended;
    }

    private interface Machine {
        /** The session-start hold: a body, or null when the page never called tagSessionHold. */
        void start(JSONObject hold, long now);
        Seen apdu(String apdu, String response, long now);
        Seen hold(JSONObject body, long now);
        List<String> sent();
        /** A reader pseudo-APDU (CLA FF) this transport never delivers to a tag: a frame vector expects sent is not run. */
        default boolean pseudo(String apdu) { return false; }
    }

    private static boolean parsed(JSONObject body) { return body != null && TagHold.parse(body.toString()) != null; }

    /** A parsed body that verifies for this card at {@code now}. */
    private static TagHold.Verdict verdict(JSONObject body, String uid, long now) {
        TagHold hold = body == null ? null : TagHold.parse(body.toString());
        return TagHold.verify(hold, hold == null ? "x" : hold.id, "program", uid, now);
    }

    // ---- TagSession ----------------------------------------------------------------------------------------------

    private static final class TagMachine implements Machine {
        long now;
        final String uid;
        final String transport;
        final List<String> sent = new ArrayList<>();
        final Map<String, String> answers = new HashMap<>();
        TagSession session;
        String sid;
        boolean lost;
        boolean refused;
        String code;
        String holdFailed;
        boolean held;
        long seq = -1;
        String verifyUid;
        String fixed;
        String frameApdu = "";

        TagMachine(String uid, String transport) { this.uid = uid; this.transport = transport; }

        @Override public List<String> sent() { return sent; }
        @Override public boolean pseudo(String apdu) { return apdu.startsWith("FF"); }

        private TagSession.Out out() {
            return new TagSession.Out() {
                @Override public void tag(String opId, String s, NdefReader.Tag tag) { sid = s; }
                @Override public void apdu(String id, String s, List<String> r, boolean ref) { refused = ref; code = ref ? "APDU_REFUSED" : null; }
                @Override public void apduExpired(String id, String s, List<String> r) { refused = true; code = "HOLD_EXPIRED"; }
                @Override public void lost(String s) { lost = true; }
                @Override public void reader(boolean on) { }
                @Override public void deadline(long atMs) { }
                @Override public void verify(String opId, String s, String holdId, String intent, String u, long n) { seq = n; verifyUid = u; }
                @Override public void hold(String opId, String s, String intent, String lock, long expiresAt) { held = true; }
                @Override public void holdFailed(String opId, String s, String c) { holdFailed = c; }
            };
        }

        @Override public void start(JSONObject hold, long at) {
            now = at;
            session = new TagSession(out(), () -> now, () -> "tag-session");
            session.transport(transport);
            TagHold parsedHold = hold == null ? null : TagHold.parse(hold.toString());
            if (parsedHold == null) assertTrue(session.start("op", "read", null, null, false, 3_600_000, now));
            else {
                fixed = parsedHold.id;
                assertTrue(session.start("op", "program", parsedHold.id, now + 240_000, false, 3_600_000, now));
            }
            assertTrue(session.found(new NdefReader.Tag(uid, false, "a", null), apdu -> {
                String hex = ApduAllowList.hex(apdu);
                if (hex.equals("9060000000") && !hex.equals(frameApdu)) return new byte[] {0x6D, 0};
                sent.add(hex);
                return unhex(answers.getOrDefault(hex, "9000"));
            }, "ntag424", 0));
            // The start hold is verified against this tag; an unverifiable one leaves the session read with its id fixed.
            if (parsedHold != null && verdict(hold, uid, now).ok()) deliver(hold);
        }

        private void deliver(JSONObject body) {
            held = false; holdFailed = null;
            session.holdResult(sid, seq, verdict(body, verifyUid, now), now);
        }

        @Override public Seen apdu(String apdu, String response, long at) {
            now = at;
            answers.put(apdu, response);
            frameApdu = apdu;
            int before = sent.size();
            lost = false; refused = false; code = null;
            session.apdus("a", sid, List.of(apdu));
            Seen seen = new Seen();
            seen.refused = refused || sent.size() == before;
            seen.code = code;
            seen.ended = lost || session.state() == TagSession.State.IDLE;
            return seen;
        }

        @Override public Seen hold(JSONObject body, long at) {
            now = at;
            lost = false; held = false; holdFailed = null; seq = -1;
            boolean ok = parsed(body);
            String id = ok ? TagHold.parse(body.toString()).id : fixed == null ? "unparsed" : fixed;
            session.holdOp("h", sid, id, ok ? TagHold.parse(body.toString()).expiresAt : null, "program", now);
            if (seq >= 0 && session.state() == TagSession.State.HELD) deliver(ok ? body : null);
            Seen seen = new Seen();
            seen.holdOk = held;
            seen.code = holdFailed;
            seen.ended = lost || session.state() == TagSession.State.IDLE;
            return seen;
        }
    }

    // ---- ReaderCard ----------------------------------------------------------------------------------------------

    private static final class Rec implements ReaderCard.Out {
        boolean lastRefused;
        String lastCode;
        long gone;
        final List<String> holdFailures = new ArrayList<>();
        @Override public void card(String session, String atr) { }
        @Override public void cardGone(String session) { gone++; }
        @Override public void apdu(String id, String session, List<String> responses, boolean refused, String code) { lastRefused = refused; lastCode = code; }
        @Override public void apduExpired(String id, String session, List<String> responses) { lastRefused = true; lastCode = "HOLD_EXPIRED"; }
        @Override public void changed() { }
        @Override public void deadline(long atMs) { }
        @Override public void holdFailed(String session, String code) { holdFailures.add(code); }
    }

    private static final class CardMachine implements Machine {
        long now;
        final String uid;
        final String transport;
        final List<String> sent = new ArrayList<>();
        final Map<String, String> answers = new HashMap<>();
        final ReaderArms arms = new ReaderArms();
        final Rec out = new Rec();
        ReaderCard card;
        JSONObject current;
        String sid;
        int next;
        /** True while a vector frame runs: the shell's own FF CA UID reads are then told apart from the frame. */
        boolean framing;

        CardMachine(String uid, String transport) { this.uid = uid; this.transport = transport; }

        @Override public List<String> sent() { return sent; }

        @Override public void start(JSONObject hold, long at) {
            now = at;
            ReaderCard.Slot slot = new ReaderCard.Slot() {
                @Override public byte[] powerOn() { return CcidTest.hex(ReaderCardTest.ATR); }
                @Override public void powerOff() { }
                @Override public boolean present() { return true; }
                @Override public byte[] transmit(byte[] apdu) {
                    String hex = ApduAllowList.hex(apdu);
                    if (hex.equals("FFCA000000") && !framing) return unhex(uid + "9000");
                    sent.add(hex);
                    return unhex(answers.getOrDefault(hex, "9000"));
                }
            };
            card = new ReaderCard(ReaderCardTest.READER, slot, out, () -> now, () -> "s" + (++next), arms, true);
            card.transport(transport);
            card.holds(new ReaderCard.Holds() {
                @Override public TagHold.Verdict verify(String holdId, String intent, String u) {
                    TagHold parsedHold = current == null ? null : TagHold.parse(current.toString());
                    return TagHold.verify(parsedHold, holdId, intent, u, now);
                }
                @Override public long wall() { return now; }
            });
            current = hold;
            if (parsed(hold)) {
                TagHold parsedHold = TagHold.parse(hold.toString());
                assertTrue(arms.arm(ReaderCardTest.READER, Intent.PROGRAM, parsedHold.id, now + 240_000, now, now).ok());
            }
            card.poll(true);
            sid = "s" + next;
        }

        @Override public Seen apdu(String apdu, String response, long at) {
            now = at;
            answers.put(apdu, response);
            int before = sent.size();
            out.lastRefused = false; out.lastCode = null;
            long gone = out.gone;
            framing = true;
            card.apdus("a", sid, List.of(apdu));
            framing = false;
            Seen seen = new Seen();
            seen.refused = out.lastRefused || sent.size() == before;
            seen.code = out.lastRefused ? (out.lastCode == null ? "APDU_REFUSED" : out.lastCode) : null;
            seen.ended = !card.open() || out.gone > gone;
            return seen;
        }

        @Override public Seen hold(JSONObject body, long at) {
            now = at;
            out.holdFailures.clear();
            current = body;
            long gone = out.gone;
            boolean heldNow = false;
            if (!parsed(body)) card.failHold(sid, "HOLD_UNVERIFIED");
            else {
                TagHold parsedHold = TagHold.parse(body.toString());
                if (card.upgraded()) card.refetchHold(sid, parsedHold.id, "program");
                else {
                    arms.drop(ReaderCardTest.READER);
                    assertTrue(arms.arm(ReaderCardTest.READER, Intent.PROGRAM, parsedHold.id, now + 240_000, now, now).ok());
                    card.checkHold(sid, true);
                }
                heldNow = card.upgraded() && out.holdFailures.isEmpty();
            }
            Seen seen = new Seen();
            seen.holdOk = heldNow;
            seen.code = out.holdFailures.isEmpty() ? null : out.holdFailures.get(0);
            seen.ended = !card.open() || out.gone > gone;
            return seen;
        }
    }

    private interface Factory { Machine make(String uid, String transport); }

    private static void run(String label, Factory factory) throws Exception {
        JSONArray cases = vectors().getJSONArray("cases");
        assertEquals(46, cases.length());
        for (int c = 0; c < cases.length(); c++) {
            JSONObject spec = cases.getJSONObject(c);
            JSONArray sessions = spec.getJSONArray("sessions");
            long base = spec.getLong("nowMs");
            Machine[] machines = new Machine[sessions.length()];
            boolean[] ended = new boolean[machines.length];
            boolean[] started = new boolean[machines.length];
            JSONArray frames = spec.getJSONArray("frames");
            for (int f = 0; f < frames.length(); f++) {
                JSONObject frame = frames.getJSONObject(f);
                String where = label + " case " + c + " (" + spec.getString("name") + ") frame " + f;
                int index = frame.getInt("session");
                if (!started[index]) {
                    JSONObject s = sessions.getJSONObject(index);
                    machines[index] = factory.make(s.getString("uid"), spec.getString("transport"));
                    machines[index].start(s.isNull("hold") ? null : s.getJSONObject("hold"), base);
                    started[index] = true;
                }
                Machine m = machines[index];
                String expect = frame.getString("expect");
                long at = frame.has("nowMs") ? frame.getLong("nowMs") : base;
                if (expect.equals("skipped")) {
                    assertTrue(where + ": the session had ended", ended[index]);
                    int before = m.sent().size();
                    if (frame.has("apdu")) m.apdu(frame.getString("apdu"), frame.getString("response"), at);
                    assertEquals(where, before, m.sent().size());
                    continue;
                }
                assertTrue(where + ": the session had ended before a frame it should run", !ended[index]);
                if (frame.has("apdu")) {
                    String apdu = frame.getString("apdu");
                    if (!expect.equals("refused") && m.pseudo(apdu)) continue;
                    int before = m.sent().size();
                    Seen seen = m.apdu(apdu, frame.getString("response"), at);
                    if (expect.equals("refused")) {
                        assertTrue(where + ": refused", seen.refused);
                        assertEquals(where, before, m.sent().size());
                        assertEquals(where + ": code", frame.getString("answer"), seen.code);
                        assertTrue(where + ": session ends", seen.ended);
                        ended[index] = true;
                    } else {
                        assertTrue(where + ": " + expect + " (" + seen.code + ")", !seen.refused);
                        assertEquals(where, before + 1, m.sent().size());
                        assertEquals(where, apdu, m.sent().get(before));
                    }
                } else {
                    Seen seen = m.hold(frame.isNull("hold") ? null : frame.getJSONObject("hold"), at);
                    if (expect.equals("held")) {
                        assertTrue(where + ": held (" + seen.code + ")", seen.holdOk);
                        assertTrue(where, !seen.ended);
                    } else {
                        assertEquals(where + ": code", frame.getString("answer"), seen.code);
                        assertTrue(where + ": session ends", seen.ended);
                        ended[index] = true;
                    }
                }
            }
        }
    }

    @Test public void everyCaseOnTheTagSession() throws Exception { run("TagSession", TagMachine::new); }

    @Test public void everyCaseOnTheReaderCard() throws Exception { run("ReaderCard", CardMachine::new); }
}
