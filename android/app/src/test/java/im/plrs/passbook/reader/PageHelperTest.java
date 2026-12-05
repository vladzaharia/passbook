package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertSame;

import java.util.ArrayList;
import java.util.List;
import org.junit.Test;

public class PageHelperTest {
    @Test public void originChangeRemovesOldResetsGateThenAddsNew() {
        List<String> log = new ArrayList<>();
        String result = PageHelper.replaceScript("old", o -> log.add("remove " + o), () -> log.add("reset"), () -> { log.add("add"); return "new"; });
        assertEquals(List.of("remove old", "reset", "add"), log);
        assertSame("new", result);
    }

    @Test public void firstInstallHasNothingToRemove() {
        List<String> log = new ArrayList<>();
        PageHelper.replaceScript(null, o -> log.add("remove"), () -> log.add("reset"), () -> { log.add("add"); return "new"; });
        assertEquals(List.of("reset", "add"), log);
    }
}
