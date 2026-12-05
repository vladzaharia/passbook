package im.plrs.passbook.reader;

import android.util.Log;
import android.webkit.WebView;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.ScriptHandler;
import androidx.webkit.WebViewFeature;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Supplier;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The small page-side helper for print and blob downloads. It is a second web message listener, {@code PassBookShell},
 * restricted to the configured origin, so admin pages that never say hello can use it, and the 8 KB bridge limit does
 * not apply. It is installed when the surface is attached, before its first load (and again if the origin changes). Messages: {@code {t:'print'}} and the blob
 * chunks {@link BlobAssembler} reads. Each is gated on a trusted main-frame page in the foreground.
 */
final class PageHelper {
    static final String NAME = "PassBookShell";
    static final int MAX_MESSAGE_CHARS = BlobAssembler.MAX_CHUNK_CHARS + 2000;
    /** Replaces window.print and remembers the last a[download] click, so a blob download keeps its file name. */
    static final String SCRIPT = "(function(){var s=window.PassBookShell;if(!s)return;"
        + "window.print=function(){s.postMessage(JSON.stringify({t:'print'}))};"
        + "document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[download]');"
        + "if(a)window.__pbDl={href:a.href,name:a.getAttribute('download')||''}},true)})();";

    private final ReaderContext ctx;
    private final Runnable print;
    private final Consumer<JSONObject> blob;
    private WebView installed;
    private String installedOrigin;
    private ScriptHandler script;

    PageHelper(ReaderContext ctx, Runnable print, Consumer<JSONObject> blob) { this.ctx = ctx; this.print = print; this.blob = blob; }

    /** Installs on the current WebView and origin when it has not been already. */
    void ensure() {
        if (ctx.web == null || ctx.config == null) return;
        WebView view = ctx.web.view;
        String origin = ctx.config.origin();
        if (!TrustedOrigin.isTrusted(origin, BuildConfig.DEV_ORIGIN)) return;
        if (view == installed && origin.equals(installedOrigin)) return;
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.removeWebMessageListener(view, NAME);
        WebViewCompat.addWebMessageListener(view, NAME, Set.of(origin), (web, message, source, mainFrame, proxy) -> {
            if (!mainFrame || !ctx.trustedPage()) return;
            if (message.getType() != WebMessageCompat.TYPE_STRING) return;
            String data = message.getData();
            if (data == null || data.length() > MAX_MESSAGE_CHARS) return;
            try {
                JSONObject json = new JSONObject(data);
                if ("print".equals(json.optString("t"))) print.run(); else blob.accept(json);
            } catch (JSONException exception) { Log.w("PassBook", "shell.message_ignored"); }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            script = replaceScript(script, ScriptHandler::remove, ctx.page::reset,
                () -> WebViewCompat.addDocumentStartJavaScript(view, SCRIPT, Set.of(origin)));
        }
        installed = view; installedOrigin = origin;
    }

    /** On an origin change: drop the old document-start script, clear the page gate, then add the new script. */
    static <T> T replaceScript(T old, Consumer<T> remove, Runnable resetGate, Supplier<T> add) {
        if (old != null) remove.accept(old);
        resetGate.run();
        return add.get();
    }

    /** The script that reads a blob: URL in the page and posts it in chunks. All values are quoted JSON strings. */
    static String readScript(String url, String mime, long cap) {
        return "(async function(u,m,cap){var s=window.PassBookShell;if(!s)return;"
            + "var id=String(Date.now())+Math.random().toString(36).slice(2,8);"
            + "var d=window.__pbDl;var name=(d&&d.href===u&&d.name)||'';"
            + "try{var b=await (await fetch(u)).blob();"
            + "if(b.size>cap){s.postMessage(JSON.stringify({id:id,error:'TOO_LARGE'}));return}"
            + "var C=393216,n=Math.max(1,Math.ceil(b.size/C));"
            + "for(var i=0;i<n;i++){var p=await new Promise(function(r,j){var f=new FileReader();"
            + "f.onload=function(){r(String(f.result).split(',')[1]||'')};f.onerror=j;"
            + "f.readAsDataURL(b.slice(i*C,Math.min(b.size,(i+1)*C)))});"
            + "s.postMessage(JSON.stringify({t:'blob',id:id,name:name,mime:m||b.type,size:b.size,seq:i,last:i===n-1,data:p}))}"
            + "}catch(e){s.postMessage(JSON.stringify({id:id,error:'READ'}))}})("
            + JSONObject.quote(url) + "," + JSONObject.quote(mime == null ? "" : mime) + "," + cap + ");";
    }
}
