/** The screen wake lock: asked at Start (or on load, quietly), let go on pause, hide and dispose. */
export function createWakeLock(notice: (text: string) => void) {
  let lock: WakeLockSentinel | null = null;
  const request = (quiet: boolean) => {
    if (!navigator.wakeLock) {
      // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
      if (quiet) console.error('scan.wake_lock_unsupported');
      return;
    }
    void navigator.wakeLock
      .request('screen')
      .then((next) => {
        lock = next;
      })
      .catch((error: unknown) => {
        // biome-ignore lint/suspicious/noConsole: the scanner has no client log; this is the one stable code
        console.error('scan.wake_lock_failed', {
          name: error instanceof DOMException ? error.name : 'unknown',
        });
        if (!quiet) notice('Screen lock unavailable.');
      });
  };
  return {
    request() {
      request(false);
    },
    /** For a view that starts itself: a refusal is logged, not announced. */
    requestQuiet() {
      request(true);
    },
    held: () => lock !== null && !lock.released,
    release() {
      void lock?.release();
      lock = null;
    },
  };
}
