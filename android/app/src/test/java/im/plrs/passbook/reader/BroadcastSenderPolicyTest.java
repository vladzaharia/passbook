package im.plrs.passbook.reader;

import static org.junit.Assert.*;
import java.util.List;
import java.util.function.Predicate;
import org.junit.Test;

public class BroadcastSenderPolicyTest {
    private static final List<String> PACKAGES = List.of("com.symbol.datawedge");
    private static final Predicate<String> NO_SYSTEM = pkg -> false;
    private static final Predicate<String> SYSTEM = "com.vendor.preinstalled"::equals;

    @Test public void api34RefusesAMissingSender() {
        assertFalse(BroadcastSenderPolicy.allows(34, null, PACKAGES, pkg -> true));
    }

    @Test public void api34RefusesAThirdPartyAppThatIsNotListed() {
        assertFalse(BroadcastSenderPolicy.allows(35, "com.evil.app", PACKAGES, NO_SYSTEM));
        assertFalse(BroadcastSenderPolicy.allows(34, "com.evil.app", List.of(), NO_SYSTEM));
    }

    @Test public void api34AcceptsAListedPackageOrASystemApp() {
        assertTrue(BroadcastSenderPolicy.allows(34, "com.symbol.datawedge", PACKAGES, NO_SYSTEM));
        assertTrue(BroadcastSenderPolicy.allows(34, "com.vendor.preinstalled", List.of(), SYSTEM));
    }

    @Test public void belowApi34TheSenderCannotBeKnownSoTheBroadcastStays() {
        assertTrue(BroadcastSenderPolicy.allows(33, null, PACKAGES, NO_SYSTEM));
        assertTrue(BroadcastSenderPolicy.allows(30, "com.evil.app", PACKAGES, NO_SYSTEM));
    }

    @Test public void theVendorTableNamesTheZebraAndDatalogicServices() {
        assertTrue(Hardware.vendorPackages().contains("com.symbol.datawedge"));
        assertTrue(Hardware.vendorPackages().contains("com.datalogic.decodewedge"));
    }
}
