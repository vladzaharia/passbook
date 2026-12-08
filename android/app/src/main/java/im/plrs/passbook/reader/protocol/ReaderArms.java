package im.plrs.passbook.reader.protocol;

import im.plrs.passbook.reader.protocol.ApduAllowList.Intent;

/**
 * Which reader is armed, and for what: {@code read} is every ready reader's default; at most one reader holds a
 * {@code write} or {@code program} arm, and arming any reader disarms the previous one. A windowed arm needs a hold and
 * an {@code expiresAt} inside {@link ApduAllowList#programArmWindowOk}, and drops back to {@code read} once it passes.
 * The hold id is the server's: an arm is only a request until the shell fetched and verified the hold for the card's UID (A11),
 * so {@link #intent} stays {@code read} until {@link #verified}; a refused hold drops the arm. Pure; thread-safe.
 */
public final class ReaderArms {
    /** Result of {@link #arm}: whether it was taken, and the reader whose write or program arm it replaced. */
    public record Result(boolean ok, String disarmed) {}

    private String active;
    private Intent intent = Intent.READ;
    /** On the monotonic clock: turning the device clock back does not extend a window. */
    private long expiresAt;
    private String holdId;
    private boolean pageLock;
    private boolean verified;
    private TagLock lock = TagLock.NONE;
    private String purpose;
    private Runnable changed = () -> { };

    /** Called (under the lock, so it must only post) when a write or program window may have opened or closed. */
    public synchronized void onChange(Runnable listener) { changed = listener == null ? () -> { } : listener; }

    /** Milliseconds until the window of the armed writer expires, or 0 when none is open. */
    public synchronized long windowLeft(long now) { return writer(now) == null ? 0 : Math.max(1, expiresAt - now); }

    /** An armed hold waiting for its card's UID: the page's id and the intent it asked for. */
    public record Pending(String hold, Intent intent, boolean pageLock) {}

    /** Arms {@code reader}; {@code expires} is epoch time against {@code wallNow}, and the window then runs on {@code elapsedNow}'s clock, which every later {@code now} is read from. False (nothing changes) for an unknown intent, a missing hold, or a window that is past or too far ahead. */
    public synchronized Result arm(String reader, Intent wanted, String hold, long expires, long wallNow, long elapsedNow) {
        return arm(reader, wanted, hold, expires, wallNow, elapsedNow, false);
    }

    /** As above; {@code wantLock} is the page's {@code lock} request, which only narrows a verified hold's. */
    public synchronized Result arm(String reader, Intent wanted, String hold, long expires, long wallNow, long elapsedNow, boolean wantLock) {
        if (reader == null || reader.isEmpty() || wanted == null) return new Result(false, null);
        boolean windowed = wanted != Intent.READ;
        if (windowed && (hold == null || hold.isEmpty() || !ApduAllowList.programArmWindowOk(expires, wallNow))) return new Result(false, null);
        String before = writer(elapsedNow);
        active = reader; intent = wanted; expiresAt = windowed ? elapsedNow + (expires - wallNow) : 0;
        holdId = windowed ? hold : null; pageLock = windowed && wantLock; verified = false; lock = TagLock.NONE; purpose = null;
        changed.run();
        return new Result(true, before != null && !before.equals(reader) ? before : null);
    }

    /** The intent that governs {@code reader} now: {@code read} unless it holds an unexpired write or program arm. */
    public synchronized Intent intent(String reader, long now) {
        return reader != null && reader.equals(writer(now)) && verified ? intent : Intent.READ;
    }

    /** The write or program arm of {@code reader} that no verified hold backs yet, or null. */
    public synchronized Pending pending(String reader, long now) {
        return reader != null && reader.equals(writer(now)) && !verified ? new Pending(holdId, intent, pageLock) : null;
    }

    /** The hold verified for the card on {@code reader}: the arm now governs, with the lock the verdict and the page's request leave and a window capped by the verdict. */
    public synchronized boolean verified(String reader, String hold, TagHold.Verdict verdict, long wallNow, long elapsedNow) {
        if (reader == null || !reader.equals(writer(elapsedNow)) || !verdict.ok() || hold == null || !hold.equals(holdId)) return false;
        verified = true;
        lock = intent == Intent.WRITE ? TagLock.effective(pageLock, verdict.lock()) : TagLock.NONE;
        purpose = intent == Intent.PROGRAM ? verdict.purpose() : null;
        expiresAt = Math.min(expiresAt, elapsedNow + Math.max(0, verdict.expiresAt() - wallNow));
        return true;
    }

    /** The lock a verified write arm allows on {@code reader}; {@link TagLock#NONE} otherwise. */
    public synchronized TagLock lock(String reader, long now) {
        return reader != null && reader.equals(writer(now)) && verified ? lock : TagLock.NONE;
    }

    /** The purpose of the verified program hold on {@code reader}, or null. */
    public synchronized String purpose(String reader, long now) {
        return reader != null && reader.equals(writer(now)) && verified ? purpose : null;
    }

    /** The hold was refused: the arm is dropped and the reader is back to {@code read}. */
    public synchronized void drop(String reader) {
        if (reader != null && reader.equals(active)) { intent = Intent.READ; expiresAt = 0; verified = false; lock = TagLock.NONE; purpose = null; holdId = null; changed.run(); }
    }

    /** The card changed or left: a verified hold belonged to that card's UID, so the arm waits for the next one. */
    public synchronized void unverify(String reader) {
        if (reader != null && reader.equals(active)) { verified = false; lock = TagLock.NONE; purpose = null; }
    }

    /** The reader holding an unexpired write or program arm, or null. Clears an expired one. */
    public synchronized String writer(long now) {
        if (intent == Intent.READ || active == null) return null;
        if (now >= expiresAt) { intent = Intent.READ; expiresAt = 0; verified = false; lock = TagLock.NONE; purpose = null; changed.run(); return null; }
        return active;
    }

    /** The reader the page named last: the armed writer, else the last one armed {@code read} or noted by {@link #seen}. */
    public synchronized String active() { return active; }

    /** A card was seen on {@code reader}: it becomes the active reader unless another holds a write or program arm. */
    public synchronized void seen(String reader, long now) {
        if (writer(now) == null) active = reader;
    }

    /** Back to {@code read} with no active reader: a new page session. */
    public synchronized void reset() { active = null; intent = Intent.READ; expiresAt = 0; verified = false; lock = TagLock.NONE; purpose = null; holdId = null; changed.run(); }

    /** A card session on {@code reader} ended: a {@code program} arm does not outlive it. */
    public synchronized void released(String reader) {
        if (intent == Intent.PROGRAM && reader != null && reader.equals(active)) drop(reader); else unverify(reader);
    }

    /** The reader went away. */
    public synchronized void forget(String reader) {
        if (reader != null && reader.equals(active)) reset();
    }
}
