import { useSyncExternalStore } from 'react';

// "Hide for now": Ask Buddy stays out of the way for this tab's session. It only ever hides;
// plan and platform gates are untouched. Cleared on sign-out and by "Show Ask Buddy".
const KEY = 'wallet-ask-buddy-hidden';
const listeners = new Set<() => void>();
let hidden = false;

function read(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return hidden;
  }
}

function write(on: boolean) {
  hidden = on;
  try {
    if (on) sessionStorage.setItem(KEY, '1');
    else sessionStorage.removeItem(KEY);
  } catch {
    // The module flag still holds for this page load.
  }
  for (const l of listeners) l();
}

export const hideAskBuddy = () => write(true);
export const showAskBuddy = () => write(false);

export function useAskBuddyHidden(): boolean {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    read,
    () => false,
  );
}
