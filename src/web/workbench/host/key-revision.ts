import { useSyncExternalStore } from 'react';
import { keyRevision, onRefusal } from './token.ts';

/** Moves each time a key is made, rolled, revoked or shown, here or in another tab: readers that failed on the 409 read again. */
export const useKeyRevision = (): number => useSyncExternalStore(onRefusal, keyRevision);
