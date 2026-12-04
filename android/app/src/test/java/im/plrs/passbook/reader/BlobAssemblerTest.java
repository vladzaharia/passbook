package im.plrs.passbook.reader;

import static org.junit.Assert.*;

import java.util.Base64;
import org.json.JSONObject;
import org.junit.Test;

public class BlobAssemblerTest {
    private static String b64(String s) { return Base64.getEncoder().encodeToString(s.getBytes()); }

    private static JSONObject chunk(String id, long size, int seq, boolean last, String data) throws Exception {
        return new JSONObject().put("t", "blob").put("id", id).put("name", "a.txt").put("mime", "text/plain")
            .put("size", size).put("seq", seq).put("last", last).put("data", data);
    }

    @Test public void assemblesInOrder() throws Exception {
        BlobAssembler a = new BlobAssembler(100);
        assertEquals(BlobAssembler.Status.MORE, a.accept(chunk("1", 4, 0, false, b64("ab"))).status());
        BlobAssembler.Outcome done = a.accept(chunk("1", 4, 1, true, b64("cd")));
        assertEquals(BlobAssembler.Status.DONE, done.status());
        assertEquals("abcd", new String(done.blob().bytes()));
        assertEquals("a.txt", done.blob().name());
    }

    @Test public void declaredSizeOverCapRefused() throws Exception {
        assertEquals("TOO_LARGE", new BlobAssembler(3).accept(chunk("1", 4, 0, true, b64("abcd"))).reason());
    }

    @Test public void accumulatedOverDeclaredRefused() throws Exception {
        BlobAssembler a = new BlobAssembler(100);
        a.accept(chunk("1", 3, 0, false, b64("ab")));
        assertEquals("TOO_LARGE", a.accept(chunk("1", 3, 1, true, b64("cdef"))).reason());
    }

    @Test public void badBase64Refused() throws Exception {
        assertEquals("BAD_BASE64", new BlobAssembler(100).accept(chunk("1", 2, 0, true, "!!notbase64")).reason());
    }

    @Test public void outOfOrderRefused() throws Exception {
        BlobAssembler a = new BlobAssembler(100);
        assertEquals("OUT_OF_ORDER", a.accept(chunk("1", 2, 1, true, b64("ab"))).reason());
        a.accept(chunk("2", 4, 0, false, b64("ab")));
        assertEquals("OUT_OF_ORDER", a.accept(chunk("2", 4, 2, true, b64("cd"))).reason());
    }

    @Test public void shortFinalRefused() throws Exception {
        assertEquals("BAD_MESSAGE", new BlobAssembler(100).accept(chunk("1", 4, 0, true, b64("ab"))).reason());
    }

    @Test public void malformedRefused() throws Exception {
        BlobAssembler a = new BlobAssembler(100);
        assertEquals("BAD_MESSAGE", a.accept(new JSONObject().put("t", "blob")).reason());
        assertEquals("BAD_MESSAGE", a.accept(chunk("1", 2, 0, true, "x".repeat(BlobAssembler.MAX_CHUNK_CHARS + 1))).reason());
    }

    @Test public void pageReportedErrors() throws Exception {
        assertEquals("TOO_LARGE", new BlobAssembler(100).accept(new JSONObject().put("id", "1").put("error", "TOO_LARGE")).reason());
        assertEquals("READ", new BlobAssembler(100).accept(new JSONObject().put("id", "1").put("error", "x")).reason());
    }

    @Test public void nameSanitizedOnDone() throws Exception {
        JSONObject c = chunk("1", 2, 0, true, b64("ab")).put("name", "../x.apk");
        assertEquals("x.bin", new BlobAssembler(100).accept(c).blob().name());
    }
}
