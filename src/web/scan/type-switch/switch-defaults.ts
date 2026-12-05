import { syncBeforeOnline } from '../offline/sync-gate.ts';
import { openLocalStores } from '../platform/local-stores.ts';
import { wipeForType } from './wipe-type.ts';

const DRAIN_MS = 5000;

export const defaultWipe = async (target: string) => {
  const { stores } = await openLocalStores(() => undefined, null);
  await wipeForType(target, stores);
};
/** Lets queued reads go up first; a stuck queue never holds the switch longer than DRAIN_MS. */
export const defaultDrain = () =>
  Promise.race([
    syncBeforeOnline().catch(() => undefined),
    new Promise<void>((done) => setTimeout(done, DRAIN_MS)),
  ]);

export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
