package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import im.plrs.passbook.reader.protocol.ApduAllowList.Gate;
import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;
import im.plrs.passbook.reader.protocol.ApduAllowList.Options;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.BeforeClass;
import org.junit.Test;

/** The shared vectors in test/vectors/reader-allow-list.json: Swift, Java and the TypeScript matcher must all agree. */
public class ApduAllowListTest {
    private static JSONObject vectors;

    @BeforeClass public static void load() throws Exception {
        Path dir = Paths.get("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/reader-allow-list.json"))) dir = dir.getParent();
        if (dir == null) throw new IOException("test/vectors/reader-allow-list.json not found");
        vectors = new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/reader-allow-list.json")), StandardCharsets.UTF_8));
    }

    @Test public void everyApduVector() throws Exception {
        JSONArray list = vectors.getJSONArray("apdu");
        assertTrue(list.length() > 0);
        for (int i = 0; i < list.length(); i++) {
            JSONObject v = list.getJSONObject(i);
            Options options = new Options(v.optBoolean("passThrough", true), v.optString("chip", "unknown"),
                v.has("ccSize") ? v.getInt("ccSize") : null, TagLock.of(v.optString("lock")), null);
            assertEquals("apdu " + v, v.getBoolean("allowed"),
                ApduAllowList.isApduAllowed(v.getString("apdu"), Intent.of(v.getString("intent")), options));
        }
    }

    @Test public void everyFrameVector() throws Exception {
        JSONArray list = vectors.getJSONArray("frames");
        for (int i = 0; i < list.length(); i++) {
            JSONObject v = list.getJSONObject(i);
            assertEquals("frame " + v, v.getBoolean("allowed"),
                ApduAllowList.isType2FrameAllowed(v.getString("frame"), v.getString("chip"), null, TagLock.of(v.optString("lock"))));
        }
    }

    @Test public void everyChipVector() throws Exception {
        JSONArray list = vectors.getJSONArray("chips");
        for (int i = 0; i < list.length(); i++)
            assertEquals(list.getJSONArray(i).toString(), list.getJSONArray(i).getString(1),
                ApduAllowList.chipFromVersion(list.getJSONArray(i).getString(0)));
    }

    @Test public void everyUidVector() throws Exception {
        JSONArray list = vectors.getJSONArray("uids");
        for (int i = 0; i < list.length(); i++) {
            JSONArray v = list.getJSONArray(i);
            assertEquals(v.toString(), v.getString(3), ApduAllowList.canonicalTagUid(v.getString(2), v.getString(0), v.getString(1)));
        }
    }

    @Test public void everyType4Sequence() throws Exception {
        JSONArray list = vectors.getJSONArray("type4");
        for (int i = 0; i < list.length(); i++) {
            JSONObject seq = list.getJSONObject(i);
            Gate gate = Gate.fresh();
            JSONArray steps = seq.getJSONArray("steps");
            for (int s = 0; s < steps.length(); s++) {
                JSONObject step = steps.getJSONObject(s);
                if (step.has("probe")) { gate = ApduAllowList.probe(gate, step.getString("probe")); continue; }
                boolean got = ApduAllowList.isApduAllowed(step.getString("apdu"), Intent.WRITE, new Options(true, "unknown", null, TagLock.NONE, gate));
                assertEquals(seq.getString("name") + " step " + (s + 1), step.getBoolean("allowed"), got);
                if (step.getBoolean("allowed")) gate = ApduAllowList.observe(gate, step.getString("apdu"), step.getString("resp"));
            }
        }
    }

    @Test public void armWindowIsBounded() throws Exception {
        long now = 1_000_000L;
        assertTrue(ApduAllowList.programArmWindowOk(now + 1, now));
        assertTrue(ApduAllowList.programArmWindowOk(now + ApduAllowList.PROGRAM_MAX_AHEAD_MS, now));
        assertFalse(ApduAllowList.programArmWindowOk(now, now));
        assertFalse(ApduAllowList.programArmWindowOk(now - 1, now));
        assertFalse(ApduAllowList.programArmWindowOk(now + ApduAllowList.PROGRAM_MAX_AHEAD_MS + 1, now));
    }
}
