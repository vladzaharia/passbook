package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import java.util.List;
import org.junit.Test;

public class VerifierOriginPolicyTest {
    private static final List<String> NONE = List.of();

    @Test public void releaseAcceptsPassBookHostsAndTheEmptyLocalPage() {
        for (String url : List.of("https://passbook.mobile/scan", "https://app.passbook.mobile/scan", "https://wallet.plrs.im/x", "")) {
            assertTrue(url, VerifierOriginPolicy.allows(false, url, NONE));
        }
    }

    @Test public void releaseRefusesOtherOriginsUnlessManaged() {
        String url = "https://verifier.example/scan";
        assertFalse(VerifierOriginPolicy.allows(false, url, NONE));
        assertFalse(VerifierOriginPolicy.allows(false, "https://passbook.mobile.evil.example/", NONE));
        assertTrue(VerifierOriginPolicy.allows(false, url, List.of("https://verifier.example")));
        assertFalse(VerifierOriginPolicy.allows(false, "https://other.example/scan", List.of("https://verifier.example")));
    }

    @Test public void aSavedForeignOriginLoadsAsTheDefaultInRelease() {
        ReaderConfig saved = new ReaderConfig("https://verifier.example/scan", List.of("pass.a"), "", "");
        ReaderConfig loaded = VerifierOriginPolicy.enforce(saved, false, NONE);
        assertEquals(ReaderConfig.DEFAULT_VERIFIER, loaded.verifierUrl());
        assertEquals(List.of("pass.a"), loaded.passTypeIds());
        assertSame(saved, VerifierOriginPolicy.enforce(saved, false, List.of("https://verifier.example")));
        assertSame(saved, VerifierOriginPolicy.enforce(saved, true, NONE));
    }

    @Test public void debugKeepsTheDevOrigin() {
        assertTrue(VerifierOriginPolicy.allows(true, "https://10.0.2.2:8443/scan", NONE));
    }

    @Test public void parsesOnlyHttpsOrigins() {
        assertEquals(List.of("https://a.example", "https://b.example:8443"),
            VerifierOriginPolicy.parse(" https://A.example/x, https://b.example:8443\nhttp://c.example javascript:1 https://a.example"));
        assertEquals(List.of(), VerifierOriginPolicy.parse(null));
        assertEquals(List.of(), VerifierOriginPolicy.parse(""));
    }
}
