package im.plrs.passbook.reader;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.json.JSONObject;
import org.junit.Test;

public final class SharedSunProtocolTest {
    @Test public void rejectsNoncanonicalEnvelopeBytesBeforeDelivery() throws Exception {
        var binding = new SharedSunHost.Binding("https://passbook.mobile", "test", "passbook-test",
            "org", "actor", "session", "reader", 2, 3, SharedSunHost.Role.SCANNER, null);
        var envelope = new JSONObject().put("version", 1).put("readerId", "reader").put("readerGeneration", 2)
            .put("ephemeral", "B" + "A".repeat(86)).put("iv", "A".repeat(16))
            .put("ciphertext", "A".repeat(26)).put("signature", "A".repeat(86));
        assertNotNull(SharedSunProtocol.envelope(envelope, binding));

        // The final sextet of each partial group has unused bits that a permissive decoder ignores.
        for (String field : new String[]{"ephemeral", "ciphertext", "signature"}) {
            String original = envelope.getString(field);
            envelope.put(field, original.substring(0, original.length() - 1) + "B");
            assertNull(field, SharedSunProtocol.envelope(envelope, binding));
            envelope.put(field, original);
        }
        envelope.put("ciphertext", "A".repeat(25));
        assertNull(SharedSunProtocol.envelope(envelope, binding));
    }
}
