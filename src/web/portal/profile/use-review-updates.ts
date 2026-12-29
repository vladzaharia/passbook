import { useEffect } from 'react';
import { isFreshSession, stepUpSessionPort } from '../../lib/step-up.ts';

// Only an open request needs live status. No background refresh or cached case data.
export function useReviewUpdates(active: boolean, load: () => Promise<void>) {
  useEffect(() => {
    if (!active) return;
    let timer: number | undefined;
    let disposed = false;
    let checking = false;
    const canCheck = () => {
      const session = stepUpSessionPort()?.read();
      return !document.hidden && (!session || isFreshSession(session, Date.now()));
    };
    function schedule() {
      if (!disposed && canCheck()) timer = window.setTimeout(check, 10_000);
    }
    async function check() {
      if (checking || disposed) return;
      window.clearTimeout(timer);
      if (!canCheck()) return;
      checking = true;
      try {
        await load();
      } finally {
        checking = false;
        schedule();
      }
    }
    schedule();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [active, load]);
}
