package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;

/** The handler's op glue on the JVM. Surfaces (Presentation, WebView, WindowArea) need a device and are not covered. */
public final class SecondaryDisplayHandlerTest {
    private final List<JSONObject> sent = new ArrayList<>();
    private SecondaryDisplayHandler handler;
    private ReaderContext ctx;

    @Before public void setUp() {
        ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), mock(ReaderContext.Ui.class));
        ctx.out = new BridgeEmitter() {
            @Override public boolean send(JSONObject message) { sent.add(message); return true; }
            @Override public int version() { return 2; }
            @Override public boolean feature(String name) { return true; }
            @Override public boolean isReady() { return true; }
        };
        handler = new SecondaryDisplayHandler(ctx);
    }

    @Test public void injectedObjectHasAHelloMethodThatStoresForDelivery() {
        String o = SecondaryDisplayHandler.OBJECT_SCRIPT;
        assertTrue(o.contains("o.hello=function(v){o.hello_=v;}"));
        assertTrue(o.contains("hello_:null"));
        assertTrue(o.contains("timeZone:null"));
        assertTrue(o.contains("if(window.PassBookCustomerDisplay)return;"));
        assertTrue(CustomerDisplayBridge.deliverScript("{\"status\":\"ready\",\"revision\":1}").contains("var h=d.hello_,"));
    }

    private void send(String text) throws Exception { handler.handle(new JSONObject(text), ctx); }

    @Test public void assignWithoutAnIdGetsNoReply() throws Exception {
        send("{\"op\":\"assignDisplays\",\"assign\":{}}");
        send("{\"op\":\"assignDisplays\",\"id\":\"\",\"assign\":{}}");
        send("{\"op\":\"assignDisplays\",\"id\":\"" + "x".repeat(101) + "\",\"assign\":{}}");
        assertTrue(sent.isEmpty());
    }

    @Test public void assignRepliesWithTheModelsVerdict() throws Exception {
        send("{\"op\":\"assignDisplays\",\"id\":\"a1\",\"assign\":{\"external\":\"customer\"}}");
        assertEquals("displaysResult", sent.get(0).getString("event"));
        assertEquals("a1", sent.get(0).getString("id"));
        assertFalse(sent.get(0).getBoolean("ok"));
        assertEquals("REGION_UNAVAILABLE", sent.get(0).getString("code"));
        send("{\"op\":\"assignDisplays\",\"id\":\"a2\",\"assign\":{\"external\":\"off\"}}");
        assertTrue(sent.get(1).getBoolean("ok"));
    }

    @Test public void postsToARegionWithNoPageAndBadBrandingAreDroppedQuietly() throws Exception {
        send("{\"op\":\"displayPost\",\"region\":\"external\",\"message\":{\"a\":1}}");
        send("{\"op\":\"customerBranding\",\"branding\":{\"name\":\"\"}}");
        send("{\"op\":\"customerStatus\",\"status\":\"bogus\"}");
        assertTrue(sent.isEmpty());
    }

    @Test public void stopAndDestroyWithNothingOpenAreSafe() {
        handler.onStop();
        handler.onReset();
        handler.onDestroy();
    }
}
