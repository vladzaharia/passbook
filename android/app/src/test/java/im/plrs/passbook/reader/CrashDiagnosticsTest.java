package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.ApplicationExitInfo;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public final class CrashDiagnosticsTest {
    @Rule public final TemporaryFolder folder = new TemporaryFolder();
    private static final Pattern CODE = Pattern.compile("^[A-Za-z0-9_.:,#+\\- ]*$");

    private static StackTraceElement frame(String cls, String method, int line) {
        return new StackTraceElement(cls, method, "File.java", line);
    }

    private static CrashReport report(String id, long at) { return new CrashReport(id, "crash", at, "1.0", "android-34", "d"); }

    @Test public void reducerKeepsOnlyOwnFramesAndTopThree() {
        String detail = CrashReducer.throwable("java.lang.IllegalStateException", new StackTraceElement[] {
            frame("android.os.Handler", "dispatch", 9), frame("im.plrs.passbook.reader.A", "a", 1),
            frame("com.other.Lib", "x", 2), frame("im.plrs.passbook.reader.B$1", "b", 2),
            frame("im.plrs.passbook.reader.C", "c", 3), frame("im.plrs.passbook.reader.D", "d", 4) });
        assertEquals("java.lang.IllegalStateException reader.A.a#1,reader.B_1.b#2,reader.C.c#3", detail);
        assertFalse(detail.contains("android.os"));
    }

    @Test public void reducerOutputIsCodesWithinTheCap() {
        String hostile = "com.x.Err https://evil.example/p?token=abc \n user@mail.com $ {}";
        String detail = CrashReducer.throwable(hostile + "x".repeat(400), new StackTraceElement[0]);
        assertTrue(detail.length() <= 200);
        assertTrue(CODE.matcher(detail).matches());
        assertFalse(detail.contains("/"));
        assertTrue(CODE.matcher(CrashReducer.appVersion("1.0 (beta)/x")).matches());
        assertTrue(CrashReducer.appVersion("v".repeat(80)).length() <= 32);
        assertEquals("unknown", CrashReducer.appVersion(""));
    }

    @Test public void uncaughtRecorderChainsAndRecordsNoMessage() throws Exception {
        File file = folder.newFile("uncaught.rec");
        List<Throwable> chained = new ArrayList<>();
        UncaughtRecorder recorder = new UncaughtRecorder(file, (t, e) -> chained.add(e), () -> 1234L);
        RuntimeException error = new IllegalStateException("secret token=abc https://x.example");
        recorder.uncaughtException(Thread.currentThread(), error);
        assertEquals(1, chained.size());
        CrashReport taken = UncaughtRecorder.take(file, "1.0", "android-34");
        assertNotNull(taken);
        assertEquals("u1234", taken.id);
        assertEquals("crash", taken.kind);
        assertEquals(1234L, taken.at);
        assertTrue(taken.detail.startsWith("java.lang.IllegalStateException"));
        assertFalse(taken.detail.contains("secret"));
        assertFalse(file.exists());
        assertNull(UncaughtRecorder.take(file, "1.0", "android-34"));
    }

    @Test public void queueIsBoundedDedupedAndAckClears() {
        File file = new File(folder.getRoot(), "q.json");
        CrashQueue queue = new CrashQueue(file);
        assertTrue(queue.add(report("a", 1)));
        assertFalse(queue.add(report("a", 1)));
        for (int i = 0; i < 30; i++) queue.add(report("r" + i, 10 + i));
        assertEquals(CrashQueue.MAX, queue.pending().size());
        assertEquals("r29", queue.pending().get(CrashQueue.MAX - 1).id);
        assertEquals("r10", queue.pending().get(0).id);
        queue.seenExit(500);
        queue.seenExit(100);
        CrashQueue reopened = new CrashQueue(file);
        assertEquals(CrashQueue.MAX, reopened.pending().size());
        assertEquals(500L, reopened.lastExit());
        reopened.ack(List.of("r10", "r11", "nope"));
        assertEquals(CrashQueue.MAX - 2, new CrashQueue(file).pending().size());
        List<String> all = new ArrayList<>();
        for (CrashReport r : reopened.pending()) all.add(r.id);
        reopened.ack(all);
        assertTrue(new CrashQueue(file).pending().isEmpty());
        assertEquals(500L, new CrashQueue(file).lastExit());
    }

    @Test public void recorderInstallsOncePerProcess() throws Exception {
        Thread.UncaughtExceptionHandler before = Thread.getDefaultUncaughtExceptionHandler();
        try {
            File file = folder.newFile("r.rec");
            assertTrue(UncaughtRecorder.install(file, () -> 1L));
            Thread.UncaughtExceptionHandler first = Thread.getDefaultUncaughtExceptionHandler();
            assertFalse(UncaughtRecorder.install(file, () -> 2L));
            assertTrue(first == Thread.getDefaultUncaughtExceptionHandler());
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(before);
        }
    }

    @Test public void ackIdsAreOneToTwentyStrings() {
        assertNull(DiagnosticsHandler.ackIds(null));
        assertNull(DiagnosticsHandler.ackIds(new org.json.JSONArray()));
        org.json.JSONArray many = new org.json.JSONArray();
        for (int i = 0; i < 21; i++) many.put("i" + i);
        assertNull(DiagnosticsHandler.ackIds(many));
        many.remove(20);
        assertEquals(20, DiagnosticsHandler.ackIds(many).size());
        assertEquals(List.of("a"), DiagnosticsHandler.ackIds(new org.json.JSONArray(List.of("a", 5, ""))));
        assertNull(DiagnosticsHandler.ackIds(new org.json.JSONArray(List.of(5))));
    }

    @Test public void queueReadsWhileAnotherThreadAcks() throws Exception {
        CrashQueue queue = new CrashQueue(new File(folder.getRoot(), "t.json"));
        for (int i = 0; i < 20; i++) queue.add(report("t" + i, i));
        Thread acker = new Thread(() -> { for (int i = 0; i < 20; i++) queue.ack(List.of("t" + i)); });
        acker.start();
        for (int i = 0; i < 200; i++) queue.pending();
        acker.join();
        assertTrue(queue.pending().isEmpty());
    }

    @Test public void damagedQueueFileStartsEmpty() throws Exception {
        File file = folder.newFile("q.json");
        java.nio.file.Files.write(file.toPath(), "{not json".getBytes());
        assertTrue(new CrashQueue(file).pending().isEmpty());
    }

    private static final class FakeExit implements ExitReasons.Exit {
        final int reason; final long at;
        FakeExit(int reason, long at) { this.reason = reason; this.at = at; }
        @Override public int reason() { return reason; }
        @Override public long timestamp() { return at; }
        @Override public int importance() { return 100; }
        @Override public int status() { return 0; }
    }

    @Test public void exitReasonsMapAndSkipAlreadySeen() {
        List<ExitReasons.Exit> exits = List.of(
            new FakeExit(ApplicationExitInfo.REASON_ANR, 400), new FakeExit(ApplicationExitInfo.REASON_USER_REQUESTED, 350),
            new FakeExit(ApplicationExitInfo.REASON_CRASH_NATIVE, 300), new FakeExit(ApplicationExitInfo.REASON_CRASH, 200),
            new FakeExit(ApplicationExitInfo.REASON_LOW_MEMORY, 150), new FakeExit(ApplicationExitInfo.REASON_CRASH, 100));
        long[] seen = { 100 };
        List<CrashReport> reports = ExitReasons.reports(exits, 100, "1.0", "android-34", seen, -1);
        assertEquals(4, reports.size());
        assertEquals("oom", reports.get(0).kind);
        assertEquals("crash", reports.get(1).kind);
        assertEquals("native", reports.get(2).kind);
        assertEquals("anr", reports.get(3).kind);
        assertEquals("x400", reports.get(3).id);
        assertEquals(400L, seen[0]);
        for (CrashReport r : reports) assertTrue(CODE.matcher(r.detail).matches() && r.detail.length() <= 200);
        assertNull(ExitReasons.kind(ApplicationExitInfo.REASON_SIGNALED));
    }

    @Test public void javaCrashWithUncaughtRecordIsReportedOnce() {
        List<ExitReasons.Exit> exits = List.of(
            new FakeExit(ApplicationExitInfo.REASON_ANR, 5000), new FakeExit(ApplicationExitInfo.REASON_CRASH_NATIVE, 1500),
            new FakeExit(ApplicationExitInfo.REASON_CRASH, 1200));
        long[] seen = { 0 };
        List<CrashReport> reports = ExitReasons.reports(exits, 0, "1.0", "android-34", seen, 1000);
        assertEquals(2, reports.size());
        assertEquals("native", reports.get(0).kind);
        assertEquals("anr", reports.get(1).kind);
        assertEquals(5000L, seen[0]);
        long[] again = { 0 };
        assertEquals(1, ExitReasons.reports(List.of(new FakeExit(ApplicationExitInfo.REASON_CRASH, 90000)), 0, "1.0", "android-34", again, 1000).size());
    }
}
