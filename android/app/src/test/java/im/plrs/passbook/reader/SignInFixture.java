package im.plrs.passbook.reader;

import static org.mockito.Mockito.mock;

import android.app.Activity;
import android.os.Handler;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;
import org.junit.Before;

/** The sign-in sequence with the browser, the cookie jar and the WebView replaced by fakes. */
abstract class SignInFixture {
    static final String CODE = "c".repeat(43);

    static final class Page implements BridgeEmitter {
        final List<JSONObject> sent = new ArrayList<>();
        boolean listsSignIn = true;
        @Override public boolean send(JSONObject message) { sent.add(message); return true; }
        @Override public int version() { return 2; }
        @Override public boolean feature(String name) { return listsSignIn && name.equals("nativeSignIn"); }
        @Override public boolean isReady() { return true; }
    }

    static final class Fake implements SignInPlatform {
        String browser = "com.example.browser";
        boolean authTab = true, launchWorks = true, exchangeWorks = true;
        final List<String> order = new ArrayList<>();
        String url, host, path;
        Boolean usedAuthTab;
        int launches, cleared;
        String binding;
        final List<String> exchanges = new ArrayList<>();
        /** Pending tasks with their delays, in scheduling order. */
        final Map<Runnable, Long> tasks = new LinkedHashMap<>();
        long now = 1000;
        @Override public String browser() { return browser; }
        @Override public boolean authTabSupported(String pkg) { return authTab; }
        @Override public boolean launch(String pkg, boolean tab, String u, String h, String p) {
            order.add("launch"); launches++; usedAuthTab = tab; url = u; host = h; path = p; return launchWorks;
        }
        @Override public void setBinding(String origin, String value) { order.add("bind"); binding = value; }
        @Override public void clearBinding(String origin) { cleared++; }
        @Override public boolean exchange(String origin, String form) {
            if (exchangeWorks) exchanges.add(origin + " " + form);
            return exchangeWorks;
        }
        @Override public void schedule(Runnable task, long delayMs) { tasks.put(task, delayMs); }
        @Override public void cancel(Runnable task) { tasks.remove(task); }
        @Override public long now() { return now; }
        /** The pending task with this delay. */
        Runnable task(long delay) {
            for (Map.Entry<Runnable, Long> entry : tasks.entrySet()) if (entry.getValue() == delay) return entry.getKey();
            return null;
        }
    }

    Page page;
    Fake fake;
    SignInHandler.Store store;
    SignInHandler handler;
    ReaderContext ctx;

    @Before public void setUp() {
        page = new Page();
        fake = new Fake();
        store = new SignInHandler.Store();
        ctx = new ReaderContext(mock(Activity.class), mock(Handler.class), new ReaderContext.Ui() {
            @Override public void notice(String text) { }
            @Override public void noticeColor(int color) { }
            @Override public void scanLabel(String text) { }
        });
        ctx.config = new ReaderConfig("https://passbook.mobile/scan", List.of("pass.im.plrs.wallet"), "", "");
        ctx.out = page;
        handler = newHandler("");
    }

    SignInHandler newHandler(String devOrigin) {
        int[] counter = {0};
        return new SignInHandler(ctx, fake, store, size -> {
            byte[] bytes = new byte[size];
            Arrays.fill(bytes, (byte) ++counter[0]);
            return bytes;
        }, devOrigin);
    }

    static JSONObject signIn(String id, String next) {
        JSONObject json = new JSONObject();
        ReaderContext.put(json, "op", "signIn");
        ReaderContext.put(json, "id", id);
        ReaderContext.put(json, "next", next);
        return json;
    }

    void start() { handler.handle(signIn("s1", "/admin/passes?x=1"), page); }

    Map<String, String> query() {
        Map<String, String> params = new HashMap<>();
        for (String pair : fake.url.substring(fake.url.indexOf('?') + 1).split("&")) {
            int eq = pair.indexOf('=');
            params.put(pair.substring(0, eq), pair.substring(eq + 1));
        }
        return params;
    }

    static String returnLink(String state) {
        return "https://passbook.mobile/auth/native/return?code=" + CODE + "&state=" + state;
    }

    static String sha(String value) throws Exception {
        return Base64.getUrlEncoder().withoutPadding()
            .encodeToString(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    JSONObject last() { return page.sent.get(page.sent.size() - 1); }
}
