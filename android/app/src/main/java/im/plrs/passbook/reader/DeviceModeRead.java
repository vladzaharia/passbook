package im.plrs.passbook.reader;

import java.util.Iterator;
import java.util.Set;
import org.json.JSONObject;

/**
 * The shell's own read of {@code GET /scan/device/type} (`readModeResponse` and `releasesLock` in
 * {@code native-device-mode.ts}). Pure. Anything the contract does not name exactly is {@link Kind#FAILED}, which keeps the lock.
 */
final class DeviceModeRead {
    enum Kind { TYPE, UNKNOWN_TYPE, UNAUTHORIZED, NO_COOKIE, FAILED }

    /** The device and org the shell locked, and the type that locked it: persisted at lock time. */
    record Identity(String deviceId, String orgId, String type, long configEpoch) {}

    final Kind kind;
    final String deviceId, orgId, type, reason;
    final long configEpoch;
    final boolean suspended;
    /** Seam for NX0d-R: the read may later carry {@code replaces: <deviceId>}. Always null today. */
    final String replaces;

    private DeviceModeRead(Kind kind, String deviceId, String orgId, String type, long configEpoch, boolean suspended,
                           String reason) {
        this.kind = kind; this.deviceId = deviceId; this.orgId = orgId; this.type = type; this.configEpoch = configEpoch;
        this.suspended = suspended; this.reason = reason; this.replaces = null;
    }

    static final DeviceModeRead FAILED = new DeviceModeRead(Kind.FAILED, null, null, null, 0, false, null);
    /** There was no device cookie to send: the credential is gone. */
    static final DeviceModeRead NO_COOKIE = new DeviceModeRead(Kind.NO_COOKIE, null, null, null, 0, false, null);

    static DeviceModeRead type(String deviceId, String orgId, String type, long epoch, boolean suspended) {
        return new DeviceModeRead(DeviceModePolicy.known(type) ? Kind.TYPE : Kind.UNKNOWN_TYPE, deviceId, orgId, type, epoch,
            suspended, null);
    }

    static DeviceModeRead unauthorized(String reason, String deviceId, String orgId) {
        return new DeviceModeRead(Kind.UNAUTHORIZED, deviceId, orgId, null, 0, false, reason);
    }

    private static final Set<String> OK_KEYS = Set.of("deviceId", "orgId", "type", "configEpoch", "suspended");

    /**
     * A 200 must hold exactly {deviceId, orgId, type, configEpoch, suspended}; a 401 must be problem+json with
     * {@code code: SCANNER_REVOKED}, a {@code reason} and a {@code deviceId}. A redirect, another status or body: failed.
     */
    static DeviceModeRead parse(int status, boolean redirected, String contentType, String body) {
        if (redirected || body == null || body.length() > 16384) return FAILED;
        try {
            JSONObject json = new JSONObject(body);
            if (status == 200) return parseOk(json);
            if (status == 401 && contentType != null && contentType.toLowerCase(java.util.Locale.ROOT).contains("json")) {
                return parseRevoked(json);
            }
        } catch (org.json.JSONException | ClassCastException malformed) { return FAILED; }
        return FAILED;
    }

    private static DeviceModeRead parseOk(JSONObject json) throws org.json.JSONException {
        for (Iterator<String> keys = json.keys(); keys.hasNext();) if (!OK_KEYS.contains(keys.next())) return FAILED;
        Object device = json.opt("deviceId"), org = json.opt("orgId"), type = json.opt("type");
        Object epoch = json.opt("configEpoch"), suspended = json.opt("suspended");
        if (!id(device) || !id(org) || !(type instanceof String) || !(suspended instanceof Boolean)) return FAILED;
        if (!(epoch instanceof Integer || epoch instanceof Long) || ((Number) epoch).longValue() < 0) return FAILED;
        return type((String) device, (String) org, (String) type, ((Number) epoch).longValue(), (Boolean) suspended);
    }

    private static DeviceModeRead parseRevoked(JSONObject json) {
        if (!"SCANNER_REVOKED".equals(json.opt("code"))) return FAILED;
        Object reason = json.opt("reason"), device = json.opt("deviceId"), org = json.opt("orgId");
        if (!"unpaired".equals(reason) && !"removed".equals(reason)) return FAILED;
        if (!id(device) || (org != null && !id(org))) return FAILED;
        return unauthorized((String) reason, (String) device, org == null ? null : (String) org);
    }

    private static boolean id(Object value) { return value instanceof String s && !s.isEmpty() && s.length() <= 64; }

    /** {@code releasesLock}: a binding match on device and org. Page messages and failures never release. */
    boolean releases(Identity locked) {
        if (locked == null) return false;
        if (kind == Kind.TYPE) {
            return deviceId.equals(locked.deviceId()) && orgId.equals(locked.orgId()) && !DeviceModePolicy.of(type).locks();
        }
        return kind == Kind.UNAUTHORIZED && "unpaired".equals(reason) && locked.deviceId().equals(deviceId)
            && (orgId == null || orgId.equals(locked.orgId()));
    }

    /** Whether this read names the device and org that are locked. */
    boolean matches(Identity locked) {
        return locked != null && deviceId != null && deviceId.equals(locked.deviceId())
            && orgId != null && orgId.equals(locked.orgId());
    }
}
