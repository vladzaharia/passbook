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

    /** The device and org the shell locked, the type that locked it and the origin that set the lock: persisted at lock time. */
    record Identity(String deviceId, String orgId, String type, long configEpoch, String origin) {
        Identity withType(String nextType, long nextEpoch) { return new Identity(deviceId, orgId, nextType, nextEpoch, origin); }
    }

    final Kind kind;
    final String deviceId, orgId, type, reason;
    final long configEpoch;
    final boolean suspended;
    /** The device this one replaced ({@code replaces} of {@code GET /scan/device/type}), only on a {@link Kind#TYPE} read; else null. */
    final String replaces;
    /** The origin this read was made against; set by {@link DeviceModeReader}. A lock only answers to its own origin. */
    final String origin;

    private DeviceModeRead(Kind kind, String deviceId, String orgId, String type, long configEpoch, boolean suspended,
                           String reason, String origin, String replaces) {
        this.origin = origin;
        this.kind = kind; this.deviceId = deviceId; this.orgId = orgId; this.type = type; this.configEpoch = configEpoch;
        this.suspended = suspended; this.reason = reason; this.replaces = replaces;
    }

    static final DeviceModeRead FAILED = new DeviceModeRead(Kind.FAILED, null, null, null, 0, false, null, null, null);
    /** There was no device cookie to send: the credential is gone. */
    static final DeviceModeRead NO_COOKIE = new DeviceModeRead(Kind.NO_COOKIE, null, null, null, 0, false, null, null, null);

    static DeviceModeRead type(String deviceId, String orgId, String type, long epoch, boolean suspended) {
        return type(deviceId, orgId, type, epoch, suspended, null);
    }

    static DeviceModeRead type(String deviceId, String orgId, String type, long epoch, boolean suspended, String replaces) {
        return new DeviceModeRead(DeviceModePolicy.known(type) ? Kind.TYPE : Kind.UNKNOWN_TYPE, deviceId, orgId, type, epoch,
            suspended, null, null, replaces);
    }

    /** The same read, made against {@code readOrigin}. */
    DeviceModeRead withOrigin(String readOrigin) {
        return new DeviceModeRead(kind, deviceId, orgId, type, configEpoch, suspended, reason, readOrigin, replaces);
    }

    static DeviceModeRead unauthorized(String reason, String deviceId, String orgId) {
        return new DeviceModeRead(Kind.UNAUTHORIZED, deviceId, orgId, null, 0, false, reason, null, null);
    }

    private static final Set<String> OK_KEYS = Set.of("deviceId", "orgId", "type", "configEpoch", "suspended", "replaces");

    /**
     * A 200 must hold exactly {deviceId, orgId, type, configEpoch, suspended} and may add {@code replaces} (an id); a 401 must be problem+json with
     * {@code code: SCANNER_REVOKED}, a {@code reason} and a {@code deviceId}. A redirect, another status or body: failed.
     */
    static DeviceModeRead parse(int status, boolean redirected, String contentType, String body) {
        if (redirected || body == null || body.length() > 16384) return FAILED;
        try {
            JSONObject json = new JSONObject(body);
            if (status == 200) return parseOk(json);
            if (status == 401 && isProblemJson(contentType)) {
                return parseRevoked(json);
            }
        } catch (org.json.JSONException | ClassCastException malformed) { return FAILED; }
        return FAILED;
    }

    /** The contract names {@code application/problem+json}; a parameter such as a charset is fine. */
    private static boolean isProblemJson(String contentType) {
        if (contentType == null) return false;
        String base = contentType.split(";", 2)[0].trim();
        return "application/problem+json".equalsIgnoreCase(base);
    }

    private static DeviceModeRead parseOk(JSONObject json) throws org.json.JSONException {
        for (Iterator<String> keys = json.keys(); keys.hasNext();) if (!OK_KEYS.contains(keys.next())) return FAILED;
        Object device = json.opt("deviceId"), org = json.opt("orgId"), type = json.opt("type");
        Object epoch = json.opt("configEpoch"), suspended = json.opt("suspended");
        if (!id(device) || !id(org) || !(type instanceof String) || !(suspended instanceof Boolean)) return FAILED;
        if (!(epoch instanceof Integer || epoch instanceof Long) || ((Number) epoch).longValue() < 0) return FAILED;
        Object replaces = json.opt("replaces");
        if (json.has("replaces") && !id(replaces)) return FAILED;
        return type((String) device, (String) org, (String) type, ((Number) epoch).longValue(), (Boolean) suspended,
            (String) replaces);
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

    /** A read that names another device, or another org, than the locked one (a missing org on a 401 is not foreign). */
    boolean foreign(Identity locked) {
        if (locked == null || deviceId == null) return false;
        return !deviceId.equals(locked.deviceId()) || (orgId != null && !orgId.equals(locked.orgId()));
    }

    /** NX0d-R: a type read from a device the server says replaces the locked one, in the locked org. Never an unauthorized read. */
    boolean replaces(Identity locked) {
        return locked != null && kind == Kind.TYPE && replaces != null && replaces.equals(locked.deviceId()) && !deviceId.equals(locked.deviceId())
            && orgId != null && orgId.equals(locked.orgId());
    }

    /** Whether this read names the device and org that are locked. */
    boolean matches(Identity locked) {
        return locked != null && deviceId != null && deviceId.equals(locked.deviceId())
            && orgId != null && orgId.equals(locked.orgId());
    }
}
