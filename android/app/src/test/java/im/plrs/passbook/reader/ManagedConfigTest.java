package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import java.util.List;
import org.junit.Test;

public final class ManagedConfigTest {
    private static final ReaderConfig SAVED =
        new ReaderConfig("https://passbook.mobile/scan", List.of("pass.im.plrs.wallet"), "", "");

    @Test public void validValuesPass() {
        ManagedConfig managed = ManagedConfig.of(" https://wallet.plrs.im/scan ", "https://passbook.mobile/scan#pair=ab_C-1", true);
        assertEquals("https://wallet.plrs.im/scan", managed.startUrl());
        assertEquals("https://passbook.mobile/scan#pair=ab_C-1", managed.pairUrl());
        assertTrue(managed.dedicated());
    }

    @Test public void startUrlMustBeHttpsOnAPassBookHostWithoutAFragment() {
        assertNull(ManagedConfig.validStart("http://passbook.mobile/scan"));
        assertNull(ManagedConfig.validStart("https://evil.example/scan"));
        assertNull(ManagedConfig.validStart("https://passbook.mobile.evil.example/scan"));
        assertNull(ManagedConfig.validStart("https://passbook.mobile:8443/scan"));
        assertNull(ManagedConfig.validStart("https://user@passbook.mobile/scan"));
        assertNull(ManagedConfig.validStart("https://passbook.mobile/scan#pair=A"));
        assertNull(ManagedConfig.validStart("https://passbook.mobile/" + "a".repeat(2048)));
        assertNull(ManagedConfig.validStart(""));
        assertNull(ManagedConfig.validStart(null));
    }

    @Test public void pairUrlMustBeTheScannerWithAPairFragment() {
        assertNull(ManagedConfig.validPair("https://passbook.mobile/scan"));
        assertNull(ManagedConfig.validPair("https://passbook.mobile/admin#pair=A"));
        assertNull(ManagedConfig.validPair("https://passbook.mobile/scan?x=1#pair=A"));
        assertNull(ManagedConfig.validPair("https://passbook.mobile/scan#other=A"));
        assertNull(ManagedConfig.validPair("https://passbook.mobile/scan#pair="));
        assertNull(ManagedConfig.validPair("https://passbook.mobile/scan#pair=a%20b"));
        assertNull(ManagedConfig.validPair("https://passbook.mobile/scan#pair=" + "a".repeat(65)));
        assertNull(ManagedConfig.validPair("https://evil.example/scan#pair=A"));
        assertNull(ManagedConfig.validPair("http://passbook.mobile/scan#pair=A"));
    }

    @Test public void invalidValuesAreDroppedIndependently() {
        ManagedConfig managed = ManagedConfig.of("https://evil.example/", "https://passbook.mobile/scan#pair=A", false);
        assertNull(managed.startUrl());
        assertEquals("https://passbook.mobile/scan#pair=A", managed.pairUrl());
        assertFalse(managed.dedicated());
    }

    @Test public void applyReplacesOnlyTheStartUrl() {
        ReaderConfig applied = ManagedConfig.of("https://wallet.plrs.im/scan", null, false).apply(SAVED);
        assertEquals("https://wallet.plrs.im/scan", applied.verifierUrl());
        assertEquals(SAVED.passTypeIds(), applied.passTypeIds());
        assertSame(SAVED, ManagedConfig.NONE.apply(SAVED));
        assertSame(SAVED, ManagedConfig.of("https://passbook.mobile/scan", null, false).apply(SAVED));
    }
}
