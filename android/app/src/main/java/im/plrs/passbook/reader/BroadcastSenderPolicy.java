package im.plrs.passbook.reader;

import java.util.Collection;

/**
 * Whether a barcode broadcast came from a known scanner service. {@code getSentFromPackage} exists from API 34: there
 * a missing or unlisted sender is refused. Below it the sender is unknowable, so the broadcast is kept: refusing every
 * one would stop hardware scanners on devices that cannot name the sender, and the read stays bounded and rate-limited.
 */
final class BroadcastSenderPolicy {
    static final int SENDER_API = 34;

    private BroadcastSenderPolicy() {}

    static boolean allows(int sdk, String sentFrom, Collection<String> vendorPackages) {
        if (sdk < SENDER_API) return true;
        return sentFrom != null && vendorPackages.contains(sentFrom);
    }

    static boolean allows(int sdk, String sentFrom) {
        return allows(sdk, sentFrom, Hardware.vendorPackages());
    }
}
