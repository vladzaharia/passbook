package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** The shared vectors in test/vectors/tag-hold.json: the Java port of parseTagHold and verifyTagHold must give the TypeScript verdicts. */
public class TagHoldTest {
    private static JSONObject load() throws Exception {
        Path dir = Paths.get("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("test/vectors/tag-hold.json"))) dir = dir.getParent();
        if (dir == null) throw new IOException("test/vectors/tag-hold.json not found");
        return new JSONObject(new String(Files.readAllBytes(dir.resolve("test/vectors/tag-hold.json")), StandardCharsets.UTF_8));
    }

    @Test public void everyVector() throws Exception {
        JSONArray cases = load().getJSONArray("cases");
        assertTrue(cases.length() >= 35);
        for (int i = 0; i < cases.length(); i++) {
            JSONObject c = cases.getJSONObject(i);
            String name = c.getString("name");
            String body = c.has("hold") ? c.get("hold").toString() : c.has("body") ? String.valueOf(c.get("body") == JSONObject.NULL ? "null" : c.get("body").toString()) : null;
            // A status case is a fetch that gave nothing.
            TagHold hold = body == null ? null : TagHold.parse(body);
            JSONObject want = c.getJSONObject("want");
            TagHold.Verdict got = hold == null
                ? new TagHold.Verdict(TagHold.UNVERIFIED, TagLock.NONE, 0, null, null)
                : TagHold.verify(hold, want.getString("id"), want.getString("intent"), want.getString("uid"), c.getLong("now"));
            JSONObject expect = c.getJSONObject("expect");
            assertEquals(name, expect.getBoolean("ok"), got.ok());
            if (!expect.getBoolean("ok")) { assertEquals(name, expect.getString("code"), got.code()); continue; }
            assertEquals(name, expect.getString("lock"), got.lock().name().toLowerCase(Locale.ROOT));
            assertEquals(name, expect.getLong("expiresAt"), got.expiresAt());
            if (expect.isNull("purpose")) assertNull(name, got.purpose()); else assertEquals(name, expect.getString("purpose"), got.purpose());
            if (expect.isNull("bind")) assertNull(name, got.bind());
            else {
                assertEquals(name, expect.getJSONObject("bind").getString("challenge"), got.bind().challenge());
                assertEquals(name, expect.getJSONObject("bind").getString("part2Sha256"), got.bind().part2Sha256());
            }
        }
    }
}
