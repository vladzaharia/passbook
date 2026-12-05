package im.plrs.passbook.reader;

import java.util.ArrayList;
import java.util.List;

/**
 * Which verifier origins Settings may switch to. Debug builds keep the dev origin; release builds take PassBook's hosts
 * and the origins an administrator lists in managed configuration ({@code allowedOrigins}). Pure.
 */
final class VerifierOriginPolicy {
    private VerifierOriginPolicy() {}

    static boolean allows(boolean debug, String url, List<String> managedOrigins) {
        if (debug || url == null || url.isEmpty()) return true;
        if (ReaderConfig.isPassBookHost(url)) return true;
        String origin = ReaderConfig.originOf(url);
        return !origin.isEmpty() && managedOrigins.contains(origin);
    }

    /** The config itself when its saved origin passes; otherwise the same settings on the default verifier. */
    static ReaderConfig enforce(ReaderConfig config, boolean debug, List<String> managedOrigins) {
        if (allows(debug, config.verifierUrl(), managedOrigins)) return config;
        return new ReaderConfig(ReaderConfig.DEFAULT_VERIFIER, config.passTypeIds(), config.barcodeAction(),
            config.barcodeExtra(), config.unverifiedScanners());
    }

    /** Origins from a managed value separated by whitespace or commas; anything that is not an https origin is dropped. */
    static List<String> parse(String value) {
        List<String> out = new ArrayList<>();
        if (value == null || value.length() > 4096) return out;
        for (String item : value.trim().split("[\\s,]+")) {
            String origin = ReaderConfig.originOf(item);
            if (!origin.isEmpty() && !out.contains(origin)) out.add(origin);
        }
        return out;
    }
}
