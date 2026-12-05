package im.plrs.passbook.reader;

import java.util.ArrayList;
import java.util.List;

/**
 * Reduces what a crash leaves behind to the contract's codes. Never the exception message, a URL, page content or a
 * token: only the exception class name and the top frames from our own package.
 */
final class CrashReducer {
    static final String OWN_PACKAGE = "im.plrs.passbook.";
    static final int MAX_DETAIL = 200;
    static final int MAX_FRAMES = 3;
    static final int MAX_VERSION = 32;

    private CrashReducer() { }

    /** Keeps the characters the contract allows and turns the rest into an underscore. */
    static String code(String value, int max) {
        if (value == null) return "";
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < value.length() && out.length() < max; i++) {
            char c = value.charAt(i);
            boolean ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
                || "_.:,#+- ".indexOf(c) >= 0;
            out.append(ok ? c : '_');
        }
        return out.toString();
    }

    /** {@code ClassName frame,frame,frame}: frames are {@code Class.method#line} from our package, top first. */
    static String throwable(String className, StackTraceElement[] frames) {
        List<String> kept = new ArrayList<>();
        if (frames != null) {
            for (StackTraceElement frame : frames) {
                if (kept.size() == MAX_FRAMES) break;
                if (frame == null || frame.getClassName() == null || !frame.getClassName().startsWith(OWN_PACKAGE)) continue;
                String simple = frame.getClassName().substring(OWN_PACKAGE.length());
                kept.add(simple + "." + frame.getMethodName() + "#" + frame.getLineNumber());
            }
        }
        String text = code(className == null || className.isEmpty() ? "unknown" : className, 100);
        if (!kept.isEmpty()) text += " " + String.join(",", kept);
        return code(text, MAX_DETAIL);
    }

    static String appVersion(String name) {
        String value = code(name, MAX_VERSION);
        return value.isEmpty() ? "unknown" : value;
    }

    static String os(int sdk) { return "android-" + sdk; }
}
