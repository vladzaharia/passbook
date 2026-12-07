package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assume.assumeTrue;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/**
 * Runs {@link SecondaryDisplayHandler#OBJECT_SCRIPT} and {@link CustomerDisplayBridge#deliverScript} in Node, with the exact
 * calls the page makes ({@code customer-display.tsx}: {@code if (typeof bridge.hello === 'function') bridge.hello(value)}, once on mount).
 * Skipped where Node is not installed.
 */
public final class CustomerDisplayHelloTest {
    private static final String RAW = "{\"status\":\"accepted\",\"revision\":4,\"level\":2}";

    /** A fresh page: the document-start script runs in a new window, as it does after every navigation. */
    private static final String PAGE = "function page(){var window={};(new Function('window',OBJECT))(window);return window;}"
        + "function deliver(window){var got=[];var d=window.PassBookCustomerDisplay;d.onmessage=function(e){got.push(e.data)};"
        + "(new Function('window','var d=window.PassBookCustomerDisplay;' + BODY))(window);return got;}"
        + "function mount(window,value){var bridge=window.PassBookCustomerDisplay;"
        + "try{if(typeof bridge.hello==='function')bridge.hello(value)}catch(e){}}";

    private static JSONObject run(String program) throws Exception {
        String bodyScript = CustomerDisplayBridge.deliverScript(RAW);
        String head = "const OBJECT=" + JSONObject.quote(SecondaryDisplayHandler.OBJECT_SCRIPT) + ";"
            + "const BODY=" + JSONObject.quote(bodyScript) + ";" + PAGE;
        Process node;
        try {
            node = new ProcessBuilder("node", "-e", head + "console.log(JSON.stringify((()=>{" + program + "})()))")
                .redirectErrorStream(true).start();
        } catch (IOException e) {
            assumeTrue("node is not installed", false);
            return null;
        }
        String out = new String(node.getInputStream().readAllBytes(), StandardCharsets.UTF_8).trim();
        assertEquals(out, 0, node.waitFor());
        return new JSONObject(out);
    }

    private static boolean keepsLevel(JSONArray got) throws Exception {
        assertEquals(1, got.length());
        return new JSONObject(got.getString(0)).has("level");
    }

    @Test public void theTypeofGuardSeesAFunction() throws Exception {
        JSONObject out = run("var w=page();return {t:typeof w.PassBookCustomerDisplay.hello};");
        assertEquals("function", out.getString("t"));
    }

    @Test public void bothHelloValuesAreAcceptedAndPickTheLevel() throws Exception {
        JSONObject out = run("var a=page();mount(a,{features:[],level:1});var b=page();mount(b,{features:['customerView'],level:2});"
            + "return {one:deliver(a),two:deliver(b)};");
        assertTrue("level 1 gets the downgraded copy", !keepsLevel(out.getJSONArray("one")));
        assertTrue("level 2 gets the raw text", keepsLevel(out.getJSONArray("two")));
        assertEquals(RAW, out.getJSONArray("two").getString(0));
        assertEquals(Integer.valueOf(2), CustomerDisplayBridge.helloLevel("{\"features\":[\"customerView\"],\"level\":2}"));
        assertEquals(Integer.valueOf(1), CustomerDisplayBridge.helloLevel("{\"features\":[],\"level\":1}"));
    }

    @Test public void aMissingHelloIsLevelOne() throws Exception {
        JSONObject out = run("return {none:deliver(page())};");
        assertTrue(!keepsLevel(out.getJSONArray("none")));
    }

    @Test public void aNavigationResetsTheLevel() throws Exception {
        JSONObject out = run("var a=page();mount(a,{features:['customerView'],level:2});var before=deliver(a);"
            + "var after=deliver(page());return {before:before,after:after};");
        assertTrue(keepsLevel(out.getJSONArray("before")));
        assertTrue(!keepsLevel(out.getJSONArray("after")));
    }
}
