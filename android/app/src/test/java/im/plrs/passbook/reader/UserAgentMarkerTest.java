package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.Test;

public class UserAgentMarkerTest {
    /** Ported from UA_RE in src/shared/contracts/native-shell.ts (parseNativeUserAgent). */
    private static final Pattern SERVER = Pattern.compile("\\bPassBookStaff/([0-9A-Za-z][0-9A-Za-z.+-]{0,31}) \\((ios|android)\\)");
    private static final String CHROME = "Mozilla/5.0 (Linux; Android 16; Pixel 9 Build/BP2A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36";

    @Test public void theMarkerIsExactlyWhatTheServerParses() {
        String ua = UserAgentMarker.append(CHROME, BuildConfig.VERSION_NAME);
        assertEquals(CHROME + " PassBookStaff/" + BuildConfig.VERSION_NAME + " (android)", ua);
        Matcher match = SERVER.matcher(ua);
        assertTrue(ua, match.find());
        assertEquals(BuildConfig.VERSION_NAME, match.group(1));
        assertEquals("android", match.group(2));
    }

    @Test public void versionsTheServerWouldRejectAreLeftOut() {
        assertEquals(CHROME, UserAgentMarker.append(CHROME, ""));
        assertEquals(CHROME, UserAgentMarker.append(CHROME, null));
        assertEquals(CHROME, UserAgentMarker.append(CHROME, "1.0 beta"));
        assertEquals(CHROME, UserAgentMarker.append(CHROME, "x".repeat(33)));
        assertFalse(SERVER.matcher(CHROME).find());
    }

    @Test public void prereleaseVersionsMatch() {
        for (String version : new String[] {"0.2.4", "1.0.0-rc.1", "2.1.0+45", "x".repeat(32)}) {
            assertTrue(version, SERVER.matcher(UserAgentMarker.marker(version)).find());
        }
    }
}
