package im.plrs.passbook.reader.protocol;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.junit.Test;

public final class ReaderShutdownTest {
    /** Blocks without honouring interrupts, as a native bulkTransfer does. */
    private static Runnable transfer(CountDownLatch started, long ms) {
        return () -> {
            started.countDown();
            long end = System.nanoTime() + ms * 1_000_000L;
            while (System.nanoTime() < end) Thread.onSpinWait();
        };
    }

    @Test public void waitsForATransferThatEndsInTime() throws Exception {
        ExecutorService io = Executors.newSingleThreadExecutor();
        CountDownLatch started = new CountDownLatch(1);
        io.execute(transfer(started, 60));
        started.await();
        Thread monitor = new Thread(() -> { try { Thread.sleep(10_000); } catch (InterruptedException stop) { /* ends */ } });
        monitor.start();
        assertTrue(ReaderShutdown.awaitIdle(io, monitor, 1000));
        assertFalse(monitor.isAlive());
    }

    @Test public void givesUpAfterTheBound() throws Exception {
        ExecutorService io = Executors.newSingleThreadExecutor();
        CountDownLatch started = new CountDownLatch(1);
        io.execute(transfer(started, 1500));
        started.await();
        long began = System.nanoTime();
        assertFalse(ReaderShutdown.awaitIdle(io, null, 100));
        assertTrue((System.nanoTime() - began) / 1_000_000L < 1000);
    }

    @Test public void boundCoversALongTransferAndOnePoll() {
        org.junit.Assert.assertEquals(3250, ReaderShutdown.boundMs(3000, 250));
        org.junit.Assert.assertEquals(500, ReaderShutdown.boundMs(100, 250));
    }

    @Test public void nothingToWaitFor() {
        assertTrue(ReaderShutdown.awaitIdle(null, null, 100));
    }
}
