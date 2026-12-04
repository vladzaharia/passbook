package im.plrs.passbook.reader.protocol;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;

/**
 * Which reader is armed, and for what: {@code read} is every ready reader's default; at most one reader holds a
 * {@code write} or {@code program} arm, and arming any reader disarms the previous one. A windowed arm needs a hold and
 * an {@code expiresAt} inside {@link ApduAllowList#programArmWindowOk}, and drops back to {@code read} once it passes.
 * The hold id is the server's, and the app cannot verify it: it is not a control here. Pure; thread-safe.
 */
public final class ReaderArms {
    /** Result of {@link #arm}: whether it was taken, and the reader whose write or program arm it replaced. */
    public record Result(boolean ok, String disarmed) {}

    private String active;
    private Intent intent = Intent.READ;
    /** On the monotonic clock: turning the device clock back does not extend a window. */
    private long expiresAt;

    /** Arms {@code reader}; {@code expires} is epoch time against {@code wallNow}, and the window then runs on {@code elapsedNow}'s clock, which every later {@code now} is read from. False (nothing changes) for an unknown intent, a missing hold, or a window that is past or too far ahead. */
    public synchronized Result arm(String reader, Intent wanted, String hold, long expires, long wallNow, long elapsedNow) {
        if (reader == null || reader.isEmpty() || wanted == null) return new Result(false, null);
        boolean windowed = wanted != Intent.READ;
        if (windowed && (hold == null || hold.isEmpty() || !ApduAllowList.programArmWindowOk(expires, wallNow))) return new Result(false, null);
        String before = writer(elapsedNow);
        active = reader; intent = wanted; expiresAt = windowed ? elapsedNow + (expires - wallNow) : 0;
        return new Result(true, before != null && !before.equals(reader) ? before : null);
    }

    /** The intent that governs {@code reader} now: {@code read} unless it holds an unexpired write or program arm. */
    public synchronized Intent intent(String reader, long now) {
        return reader != null && reader.equals(writer(now)) ? intent : Intent.READ;
    }

    /** The reader holding an unexpired write or program arm, or null. Clears an expired one. */
    public synchronized String writer(long now) {
        if (intent == Intent.READ || active == null) return null;
        if (now >= expiresAt) { intent = Intent.READ; expiresAt = 0; return null; }
        return active;
    }

    /** The reader the page named last: the armed writer, else the last one armed {@code read} or noted by {@link #seen}. */
    public synchronized String active() { return active; }

    /** A card was seen on {@code reader}: it becomes the active reader unless another holds a write or program arm. */
    public synchronized void seen(String reader, long now) {
        if (writer(now) == null) active = reader;
    }

    /** Back to {@code read} with no active reader: a new page session. */
    public synchronized void reset() { active = null; intent = Intent.READ; expiresAt = 0; }

    /** A card session on {@code reader} ended: a {@code program} arm does not outlive it. */
    public synchronized void released(String reader) {
        if (intent == Intent.PROGRAM && reader != null && reader.equals(active)) { intent = Intent.READ; expiresAt = 0; }
    }

    /** The reader went away. */
    public synchronized void forget(String reader) {
        if (reader != null && reader.equals(active)) reset();
    }
}
