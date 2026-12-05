package im.plrs.passbook.reader;

import static org.junit.Assert.*;

import org.junit.Test;

public class ShellPolicyTest {
    private static final String O = "https://passbook.mobile";

    @Test public void adminAndCustomerPathsBuildUrls() {
        assertEquals(O + "/admin", ShellPolicy.windowUrl(O, "admin", "/admin"));
        assertEquals(O + "/admin/o/1/passes?x=1", ShellPolicy.windowUrl(O, "admin", "/admin/o/1/passes?x=1"));
        assertEquals(O + "/scan/display", ShellPolicy.windowUrl(O, "customer", "/scan/display"));
    }

    @Test public void kindMustMatchPath() {
        assertNull(ShellPolicy.windowUrl(O, "admin", "/scan"));
        assertNull(ShellPolicy.windowUrl(O, "customer", "/admin"));
        assertNull(ShellPolicy.windowUrl(O, "admin", "/administrator"));
        assertNull(ShellPolicy.windowUrl(O, "other", "/admin"));
        assertNull(ShellPolicy.windowUrl(O, null, "/admin"));
    }

    @Test public void badPathsRefused() {
        for (String path : new String[] {"//evil.com", "/admin/../auth", "/admin/%2e%2e/x", "/auth/x", "admin", "", null,
            "/admin\\x", "/admin x", "/admin#f", "/admin/\n", "/" + "a".repeat(600)}) {
            assertNull(String.valueOf(path), ShellPolicy.windowUrl(O, "admin", path));
        }
    }

    @Test public void encodedTricksAreDecodedThenChecked() {
        for (String path : new String[] {"/admin%2F..%2Fauth", "/admin/%2E%2E/x", "/admin/%252e%252e/x", "/admin%2F%2Fx/%2e",
            "/admin/%5Cx", "/admin/%00", "/admin/%2Fauth/../x", "/admin/%zz"}) {
            assertNull(path, ShellPolicy.windowUrl(O, "admin", path));
        }
        assertEquals(O + "/admin/a%2Fb", ShellPolicy.windowUrl(O, "admin", "/admin/a%2Fb"));
    }

    @Test public void idBounds() {
        assertTrue(ShellPolicy.validId("a"));
        assertTrue(ShellPolicy.validId("a".repeat(100)));
        assertFalse(ShellPolicy.validId(""));
        assertFalse(ShellPolicy.validId(null));
        assertFalse(ShellPolicy.validId("a".repeat(101)));
    }

    @Test public void windowUrlRevalidated() {
        assertTrue(ShellPolicy.validWindowUrl(O + "/admin/x", ""));
        assertFalse(ShellPolicy.validWindowUrl("https://evil.com/admin", ""));
        assertFalse(ShellPolicy.validWindowUrl("http://passbook.mobile/admin", ""));
        assertFalse(ShellPolicy.validWindowUrl(O + "/auth/x", ""));
        assertFalse(ShellPolicy.validWindowUrl(null, ""));
    }
}
