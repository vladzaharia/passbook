package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public final class StrictJsonTest {
    @Test public void aRepeatedKeyKeepsItsLastValueAsInJavaScript() {
        assertEquals("{\"b\":2,\"a\":3}", StrictJson.normalize("{\"a\":1,\"b\":2,\"a\":3}"));
        assertEquals("{ \"a\":3}", StrictJson.normalize("{ \"a\":1, \"a\":3}"));
        assertEquals("{\"a\":3}", StrictJson.normalize("{\"a\":{\"x\":1,\"x\":2},\"a\":3}"));
        assertEquals("{\"a\":{\"x\":2}}", StrictJson.normalize("{\"a\":{\"x\":1,\"x\":2}}"));
    }

    @Test public void keysAreComparedAfterEscapesAreResolved() {
        assertEquals("{\"a\":2}", StrictJson.normalize("{\"\\u0061\":1,\"a\":2}"));
    }

    @Test public void helloAndMessagesSeeTheLastDuplicate() {
        assertEquals(Integer.valueOf(2), CustomerDisplayBridge.helloLevel("{\"level\":1,\"level\":2}"));
        assertNull(CustomerDisplayBridge.helloLevel("{\"level\":2,\"level\":0}"));
        assertNull(CustomerDisplayBridge.message("{\"status\":\"ready\",\"status\":\"bogus\",\"revision\":1}", 2));
        assertEquals("{\"status\":\"ready\",\"revision\":1}",
            new org.json.JSONObject(CustomerDisplayBridge.message("{\"status\":\"bogus\",\"status\":\"ready\",\"revision\":1}", 2)).toString().replace("\"revision\":1,\"status\":\"ready\"", "\"status\":\"ready\",\"revision\":1"));
    }

    @Test public void syntaxErrorsStillFail() {
        assertNull(StrictJson.normalize("{'a':1}"));
        assertNull(StrictJson.normalize("{\"a\":1,}"));
        assertEquals("{}", StrictJson.normalize("{}"));
    }
}
