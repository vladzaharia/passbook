package im.plrs.passbook.reader;

import java.util.Collection;
import java.util.function.Predicate;

/**
 * Whether a barcode broadcast came from a known scanner service. {@code getSentFromPackage} exists from API 34: there
 * a missing sender is refused, and so is any third-party app that is not in the vendor's package list. A system or
 * preinstalled app is accepted, which covers vendor services whose package name is unconfirmed. Below API 34 the
 * sender is unknowable, so the broadcast is kept: refusing every one would stop hardware scanners on those devices,
 * and the read stays bounded and rate-limited. Pure: the package lookup is injected.
 */
final class BroadcastSenderPolicy {
    static final int SENDER_API = 34;

    private BroadcastSenderPolicy() {}

    static boolean allows(int sdk, String sentFrom, Collection<String> packages, Predicate<String> isSystemApp) {
        if (sdk < SENDER_API) return true;
        if (sentFrom == null) return false;
        return packages.contains(sentFrom) || isSystemApp.test(sentFrom);
    }
}
