package im.plrs.passbook.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import android.app.Activity;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.view.InputDevice;
import java.util.List;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.mockito.MockedStatic;

/** The lock-task glue as DeviceModeHandler and LockTaskHandler wire it: release on a lost credential, origin guard, wipe gate. */
public final class DeviceModeLockTaskWiringTest {
    private static final String ORIGIN = "https://passbook.mobile";

    private static final class Fake implements LockTaskPolicy.Os, LockTaskPolicy.Store {
        boolean held, owned;
        int starts;
        @Override public boolean permitted() { return true; }
        @Override public boolean dedicated() { return true; }
        @Override public boolean start() { starts++; held = true; return true; }
        @Override public void stop() { held = false; }
        @Override public boolean lockTaskHeld() { return held; }
        @Override public boolean owned() { return owned; }
        @Override public void owned(boolean value) { owned = value; }
    }

    private MockedStatic<InputDevice> inputs;
    private Activity activity;
    private ReaderContext ctx;
    private DeviceModeHandler handler;

    @Before public void setUp() {
        inputs = mockStatic(InputDevice.class);
        inputs.when(InputDevice::getDeviceIds).thenReturn(new int[0]);
        activity = mock(Activity.class);
        when(activity.getPackageManager()).thenReturn(mock(PackageManager.class));
        when(activity.getPackageName()).thenReturn("im.plrs.passbook.reader");
        SharedPreferences prefs = mock(SharedPreferences.class);
        SharedPreferences.Editor editor = mock(SharedPreferences.Editor.class);
        when(prefs.edit()).thenReturn(editor);
        when(editor.putBoolean(anyString(), anyBoolean())).thenReturn(editor);
        when(editor.putString(anyString(), org.mockito.ArgumentMatchers.any())).thenReturn(editor);
        when(editor.remove(anyString())).thenReturn(editor);
        when(prefs.getBoolean("owned", false)).thenReturn(true);
        when(activity.getSharedPreferences(anyString(), anyInt())).thenReturn(prefs);
        ctx = new ReaderContext(activity, mock(Handler.class), new ReaderContext.Ui() {
            @Override public void notice(String text) { }
            @Override public void noticeColor(int color) { }
            @Override public void scanLabel(String text) { }
        });
        ctx.config = new ReaderConfig(ORIGIN + "/scan", List.of("pass.im.plrs.wallet"), "", "");
        for (BridgeHandler each : new HandlerRegistry(ctx).all()) if (each instanceof DeviceModeHandler h) handler = h;
    }

    @After public void tearDown() { inputs.close(); }

    @Test public void anUnauthorizedReadReleasesOurLock() {
        handler.readDone(ORIGIN, DeviceModeRead.unauthorized("revoked", "d1", "o1"), null);
        verify(activity).stopLockTask();
    }

    @Test public void aMissingCookieReleasesOurLock() {
        handler.readDone(ORIGIN, DeviceModeRead.NO_COOKIE, null);
        verify(activity).stopLockTask();
    }

    @Test public void aReadAboutAnotherOriginReleasesNothing() {
        assertFalse(handler.readDone("https://other.example", DeviceModeRead.NO_COOKIE, null));
        assertFalse(handler.readDone("https://other.example", DeviceModeRead.unauthorized("revoked", "d1", "o1"), null));
        verify(activity, never()).stopLockTask();
    }

    @Test public void aReadFinishingAfterDestroyDoesNothing() {
        handler.onDestroy();
        handler.done(ORIGIN, DeviceModeRead.unauthorized("revoked", "d1", "o1"), List.of(), 0);
        verify(activity, never()).stopLockTask();
    }

    @Test public void aMatchingReadIsApplied() {
        assertTrue(handler.readDone(ORIGIN, DeviceModeRead.FAILED, null));
    }

    private LockTaskHandler locking(Fake fake, boolean[] wipe) {
        LockTaskPolicy policy = new LockTaskPolicy(fake, fake);
        return new LockTaskHandler(ctx, () -> DeviceModePolicy.of("scanner"), () -> { }, () -> wipe[0], policy);
    }

    @Test public void anOwedWipeHoldsBackTheAutoLockOnTypeAndOnResume() {
        Fake fake = new Fake();
        boolean[] wipe = {true};
        LockTaskHandler lock = locking(fake, wipe);
        lock.typeConfirmed();
        lock.onResume();
        lock.recheck();
        assertEquals(0, fake.starts);
        wipe[0] = false;
        lock.onResume();
        assertEquals(0, fake.starts); // a held-back read did not confirm the type
        lock.typeConfirmed();
        assertEquals(1, fake.starts);
    }

    @Test public void theLockIsTakenAgainOnceAnEarlierStopHasFinished() {
        Fake fake = new Fake();
        LockTaskHandler lock = locking(fake, new boolean[] {false});
        fake.held = true;
        lock.typeConfirmed();
        assertEquals(0, fake.starts);
        fake.held = false;
        lock.recheck();
        assertEquals(1, fake.starts);
    }
}
