package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import java.util.List;
import org.junit.Test;

public class BroadcastSenderPolicyTest {
    private static final List<String> PACKAGES = List.of("com.symbol.datawedge", "com.sunmi.scanner");

    @Test public void api34RefusesAMissingOrUnknownSender() {
        assertFalse(BroadcastSenderPolicy.allows(34, null, PACKAGES));
        assertFalse(BroadcastSenderPolicy.allows(35, "com.evil.app", PACKAGES));
    }

    @Test public void api34AcceptsAListedVendorService() {
        assertTrue(BroadcastSenderPolicy.allows(34, "com.symbol.datawedge", PACKAGES));
    }

    @Test public void belowApi34TheSenderCannotBeKnownSoTheBroadcastStays() {
        assertTrue(BroadcastSenderPolicy.allows(33, null, PACKAGES));
        assertTrue(BroadcastSenderPolicy.allows(30, "com.evil.app", PACKAGES));
    }

    @Test public void theVendorTableNamesTheZebraService() {
        assertTrue(Hardware.vendorPackages().contains("com.symbol.datawedge"));
        assertTrue(BroadcastSenderPolicy.allows(34, "com.symbol.datawedge"));
        assertFalse(BroadcastSenderPolicy.allows(34, null));
    }
}
