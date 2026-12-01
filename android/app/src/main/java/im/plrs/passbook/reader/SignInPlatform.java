package im.plrs.passbook.reader;

import androidx.activity.ComponentActivity;

/** What sign-in needs from Android. The real one is {@link AndroidSignIn}; tests use a fake. */
interface SignInPlatform {
    /** How an Auth Tab ended. */
    enum Ended { RETURNED, CANCELLED, UNVERIFIED, FAILED }

    interface Sink { void ended(Ended how, String uri); }

    /** After {@code super.onCreate}, before STARTED: register the Auth Tab result launcher. */
    default void register(ComponentActivity activity, Sink sink) {}
    /** Package of a browser that supports Custom Tabs, or null. */
    String browser();
    boolean authTabSupported(String browser);
    /** Opens {@code url} in the browser; false when it could not be started. */
    boolean launch(String browser, boolean authTab, String url, String redirectHost, String redirectPath);
    /** Puts the binding cookie in the WebView's jar. */
    void setBinding(String origin, String value);
    /** Drops the binding cookie. */
    void clearBinding(String origin);
    /** POSTs the exchange form in the WebView; false when there is no WebView to do it. */
    boolean exchange(String origin, String form);
    void schedule(Runnable task, long delayMs);
    void cancel(Runnable task);
    /** Monotonic milliseconds. */
    long now();
}
