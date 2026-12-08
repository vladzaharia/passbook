package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

public class DeviceModePolicyTest {
    private static String contract(String name) throws Exception {
        File file = new File("../../src/shared/" + name);
        if (!file.exists()) throw new AssertionError("Contract not found: " + file.getAbsolutePath());
        return new String(Files.readAllBytes(file.toPath()), java.nio.charset.StandardCharsets.UTF_8);
    }

    private static List<String> list(String source, String name) {
        int start = source.indexOf("export const " + name + " = [");
        int end = source.indexOf("] as const", start);
        if (start < 0 || end < 0) throw new AssertionError("List not found: " + name);
        List<String> out = new ArrayList<>();
        Matcher match = Pattern.compile("'([^']+)'").matcher(source.substring(start, end));
        while (match.find()) out.add(match.group(1));
        return out;
    }

    // L5: the tables cannot drift from the contract.
    @Test public void tablesMatchTheContract() throws Exception {
        String policy = contract("contracts/native-device-policy.ts");
        assertEquals(Set.copyOf(list(policy, "LOCKED_PROFILE_ALLOWED_OPS")), DeviceModePolicy.LOCKED_ALLOWED_OPS);
        assertEquals(list(policy, "DEVICE_MODE_TEARDOWN"), DeviceModePolicy.TEARDOWN);
        assertEquals(list(policy, "DEVICE_MODE_RELEASE_WIPE"), DeviceModePolicy.RELEASE_WIPE);
        List<String> types = list(contract("scan-roles.ts"), "DEVICE_TYPES");
        assertEquals(types, DeviceModePolicy.TYPES);
        for (String type : types) {
            Matcher lock = Pattern.compile("\\b" + type + ": (LOCKED|\\{\\s*lock: '(\\w+)')").matcher(policy);
            assertTrue(type, lock.find());
            boolean leaves = "leave".equals(lock.group(2));
            assertEquals(type, !leaves, DeviceModePolicy.of(type).locks());
            // N2b: the profile's own `brightness:` value, not only its lock, decides who may set the backlight.
            Matcher backlight = Pattern.compile("\\b" + type + ": (LOCKED|\\{[^}]*?brightness: '(\\w+)')", Pattern.DOTALL).matcher(policy);
            assertTrue(type + " brightness", backlight.find());
            String owner = "LOCKED".equals(backlight.group(1)) ? lockedBrightness(policy) : backlight.group(2);
            assertEquals(type + " brightness owner", "page".equals(owner), DeviceModePolicy.of(type).allows("brightness", null));
        }
    }

    private static String lockedBrightness(String policy) {
        Matcher locked = Pattern.compile("const LOCKED: DeviceModeProfile = \\{[^}]*?brightness: '(\\w+)'", Pattern.DOTALL).matcher(policy);
        assertTrue("LOCKED brightness", locked.find());
        return locked.group(1);
    }

    @Test public void noStoredTypeIsUnmanaged() {
        DeviceModePolicy.Profile profile = DeviceModePolicy.of(null);
        assertEquals("scanner", profile.type());
        assertFalse(profile.locks());
        assertFalse(profile.allows("brightness", null));
        assertTrue(profile.allows("signIn", null));
        assertFalse(DeviceModePolicy.known(null));
    }

    @Test public void staffTypesAllowEveryOp() {
        for (String type : List.of("scanner", "operator")) {
            DeviceModePolicy.Profile profile = DeviceModePolicy.of(type);
            for (String op : List.of("signIn", "lockTask", "openSettings", "apdu", "anythingNew")) {
                assertTrue(type + " " + op, profile.allows(op, null));
            }
            assertTrue(profile.allows("tagSession", "program"));
            assertFalse(type + " brightness", profile.allows("brightness", null));
        }
    }

    @Test public void brightnessIsPageOwnedOnLockedTypesOnly() {
        for (String type : List.of("scanner", "operator")) assertFalse(type, DeviceModePolicy.of(type).allows("brightness", null));
        for (String type : List.of("customer", "monitor", "kiosk", "unknown-future-type")) {
            assertTrue(type, DeviceModePolicy.of(type).allows("brightness", null));
        }
    }

    /** B0 only declares the op: advertising `brightness` while `restoreBrightness` does nothing would leave a page-set level behind. */
    @Test public void noBrightnessFeatureWhileRestoreBrightnessIsANoOp() throws Exception {
        Path dir = Path.of("src/main/java/im/plrs/passbook/reader");
        boolean restores = false, advertises = false;
        try (var files = Files.list(dir)) {
            for (Path file : (Iterable<Path>) files.filter(f -> f.toString().endsWith(".java"))::iterator) {
                if (file.getFileName().toString().equals("DeviceModePolicy.java")) continue;
                String source = new String(Files.readAllBytes(file), java.nio.charset.StandardCharsets.UTF_8);
                if (source.contains("\"restoreBrightness\"") || source.contains("restoreBrightness(")) restores = true;
                if (source.contains("\"brightness\"")) advertises = true;
            }
        }
        assertTrue("brightness is advertised but restoreBrightness is a no-op", !advertises || restores);
    }

    @Test public void lockedTypesAllowOnlyTheListedOps() {
        for (String type : List.of("customer", "monitor", "kiosk")) {
            DeviceModePolicy.Profile profile = DeviceModePolicy.of(type);
            for (String entry : DeviceModePolicy.LOCKED_ALLOWED_OPS) {
                String[] parts = entry.split(":");
                assertTrue(type + " " + entry, profile.allows(parts[0], parts.length > 1 ? parts[1] : null));
            }
            for (String op : List.of("apdu", "tagCommand", "readerApdu", "tagWrite", "signIn", "openSettings", "openWindow",
                "assignDisplays", "displayPost", "lockTask", "futureOp", "")) {
                assertFalse(type + " " + op, profile.allows(op, null));
            }
        }
    }

    @Test public void intentsDecide() {
        DeviceModePolicy.Profile kiosk = DeviceModePolicy.of("kiosk");
        assertTrue(kiosk.allows("tagSession", null));
        assertTrue(kiosk.allows("tagSession", "read"));
        assertFalse(kiosk.allows("tagSession", "write"));
        assertFalse(kiosk.allows("tagSession", "program"));
        assertTrue(kiosk.allows("readerArm", "read"));
        assertFalse(kiosk.allows("readerArm", "write"));
        assertFalse(kiosk.allows("readerArm", null));
        assertFalse(kiosk.allows("start", "write"));
        assertFalse(kiosk.allows("tagSession", 7));
        assertFalse(kiosk.allows("tagSession", new Object()));
    }

    @Test public void profilesFollowTheTable() {
        DeviceModePolicy.Profile scanner = DeviceModePolicy.of("scanner"), operator = DeviceModePolicy.of("operator");
        assertEquals(DeviceModePolicy.Awake.ARMED, scanner.awake());
        assertEquals(DeviceModePolicy.Awake.FOREGROUND, operator.awake());
        for (String type : List.of("customer", "monitor", "kiosk")) {
            DeviceModePolicy.Profile profile = DeviceModePolicy.of(type);
            assertEquals(DeviceModePolicy.Awake.ALWAYS, profile.awake());
            assertTrue(profile.barsHidden() && profile.secondariesOff() && profile.scanOnly());
        }
        assertFalse(scanner.scanOnly() || scanner.barsHidden() || scanner.secondariesOff());
    }

    @Test public void anUnknownTypeLocksAsKiosk() {
        DeviceModePolicy.Profile profile = DeviceModePolicy.of("hologram");
        assertTrue(profile.locks());
        assertEquals("kiosk", profile.type());
    }
}
