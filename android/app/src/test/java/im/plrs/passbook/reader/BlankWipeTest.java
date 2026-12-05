package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;
import org.junit.Test;

public final class BlankWipeTest {
    static final class Clock implements Delayer {
        final List<Runnable> tasks = new ArrayList<>();
        @Override public void after(Runnable task, long delayMs) { tasks.add(task); }
        @Override public void cancel(Runnable task) { tasks.remove(task); }
        void fireAll() { for (Runnable task : new ArrayList<>(tasks)) { tasks.remove(task); task.run(); } }
    }

    @Test public void aBlankWaitEndsOnThePageFinishingOnce() {
        Clock clock = new Clock();
        BlankWaiter waiter = new BlankWaiter(clock);
        List<String> log = new ArrayList<>();
        waiter.arm(() -> log.add("a"));
        waiter.blankFinished();
        waiter.blankFinished();
        assertEquals(List.of("a"), log);
        assertTrue(clock.tasks.isEmpty());
    }

    @Test public void aBlankWaitEndsOnItsTimeout() {
        Clock clock = new Clock();
        BlankWaiter waiter = new BlankWaiter(clock);
        List<String> log = new ArrayList<>();
        waiter.arm(() -> log.add("a"));
        clock.fireAll();
        assertEquals(List.of("a"), log);
    }

    @Test public void aStaleTimeoutNeverFiresALaterWait() {
        Clock clock = new Clock();
        BlankWaiter waiter = new BlankWaiter(clock);
        List<String> log = new ArrayList<>();
        waiter.arm(() -> log.add("a"));
        Runnable stale = clock.tasks.get(0);
        waiter.blankFinished();
        waiter.arm(() -> log.add("b"));
        stale.run();
        assertEquals(List.of("a"), log);
        waiter.blankFinished();
        assertEquals(List.of("a", "b"), log);
    }

    @Test public void aNewWaitFinishesTheEarlierOne() {
        Clock clock = new Clock();
        BlankWaiter waiter = new BlankWaiter(clock);
        List<String> log = new ArrayList<>();
        waiter.arm(() -> log.add("a"));
        waiter.arm(() -> log.add("b"));
        assertEquals(List.of("a"), log);
        waiter.blankFinished();
        assertEquals(List.of("a", "b"), log);
    }

    private static final class Jar implements SiteWipe.Jar {
        final List<String> log = new ArrayList<>();
        Consumer<Boolean> callback;
        String left;
        boolean manual;
        @Override public void removeAllCookies(Consumer<Boolean> done) { log.add("remove"); if (manual) callback = done; else done.accept(true); }
        @Override public void flush() { log.add("flush"); }
        @Override public void deleteStorage() { log.add("storage"); }
        @Override public String cookies() { log.add("check"); return left; }
    }

    @Test public void theWipeRunsInOrderAndVerifiesTheJar() {
        Clock clock = new Clock();
        Jar jar = new Jar();
        List<Boolean> done = new ArrayList<>();
        new SiteWipe(clock).run(jar, done::add);
        assertEquals(List.of("remove", "flush", "storage", "check"), jar.log);
        assertEquals(List.of(true), done);
        assertTrue(clock.tasks.isEmpty());
    }

    @Test public void aLeftoverCookieFailsTheWipe() {
        Jar jar = new Jar();
        jar.left = "__Host-wallet_scan=x";
        List<Boolean> done = new ArrayList<>();
        new SiteWipe(new Clock()).run(jar, done::add);
        assertEquals(List.of(false), done);
        jar.left = "";
        done.clear();
        new SiteWipe(new Clock()).run(jar, done::add);
        assertEquals(List.of(true), done);
    }

    @Test public void aCallbackThatNeverComesFailsAfterTheTimeoutAndLateOnesAreIgnored() {
        Clock clock = new Clock();
        Jar jar = new Jar();
        jar.manual = true;
        List<Boolean> done = new ArrayList<>();
        new SiteWipe(clock).run(jar, done::add);
        assertTrue(done.isEmpty());
        clock.fireAll();
        assertEquals(List.of(false), done);
        jar.callback.accept(true);
        assertEquals(List.of(false), done);
        assertFalse(jar.log.contains("storage"));
    }
}
