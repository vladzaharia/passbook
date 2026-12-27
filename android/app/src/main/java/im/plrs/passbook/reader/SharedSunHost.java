package im.plrs.passbook.reader;

import org.json.JSONObject;

/**
 * A native installation supplies this port only after managed provisioning and qualification.
 * No page message or device preference installs a host. The host owns the physical transport,
 * validates the issuer's authorization and seals the read before the bridge receives it.
 */
interface SharedSunHost {
    enum Role { SCANNER, HOLDER }

    record Binding(String origin, String mode, String issuer, String orgId, String actorId,
                   String sessionId, String readerId, long readerGeneration, long writerGeneration,
                   Role role, String holderPassId) {
        private static boolean validId(String id) {
            return id != null && id.matches("[A-Za-z0-9_-]{1,64}");
        }

        boolean eligible() {
            return "test".equals(mode) && "passbook-test".equals(issuer)
                && origin != null && TrustedOrigin.isTrusted(origin)
                && validId(orgId) && validId(actorId) && validId(sessionId) && validId(readerId)
                && readerGeneration > 0 && readerGeneration <= 0xffffffffL && writerGeneration > 0
                && (role == Role.HOLDER ? validId(holderPassId) : role == Role.SCANNER && holderPassId == null);
        }

        boolean permits(SharedSunProtocol.Intent intent) {
            return (role == Role.HOLDER ? "handover" : "check_in").equals(intent.action());
        }
    }

    /** The live qualified binding, or null after revocation, disconnection or loss of authorization. */
    Binding current();

    /** Revalidate the exact operation, action, deadline and signature against native issuer authority. */
    boolean authorized(Binding expected, SharedSunProtocol.Intent intent);

    interface Listener {
        void sealed(JSONObject envelope);
        void failed();

        /** Fired only after the encounter is over and the field is clear, including after cancellation. */
        void removed();
    }

    /** Start a single encounter. Called on main, never blocks. The host must reject reused operations. */
    void start(Binding expected, SharedSunProtocol.Intent intent, Listener listener);

    /** Stop any pending read. The removal callback, not cancellation, returns ordinary input to the page. */
    void cancel(Listener listener);
}
