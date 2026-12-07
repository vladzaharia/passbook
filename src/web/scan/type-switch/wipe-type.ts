import { clearModes } from '../machine/mode-store.ts';
import { forgetShell } from '../offline/sw-shell.ts';
import type { LocalStores } from '../offline/wipe.ts';

/** Learned operator keys, one list per signed-in person. */
const OPERATOR_PREFIX = 'op.learned.';
/** What an admin scope left behind; a public screen keeps none of it. */
const SCOPE_KEYS = ['passbook-admin-scope', 'wallet-org-filter'];
export const PUBLIC_TYPES = ['kiosk', 'customer', 'monitor'];

/**
 * Drops what the old type held: the roster, unsure reads, the kept session, the shell cache and the
 * operator's learned keys; a public screen also drops the admin scope. The queue stays: it goes up
 * on the next contact and the server judges each row against the switch.
 */
export async function wipeForType(
  target: string,
  stores: Pick<LocalStores, 'unsure' | 'roster' | 'meta'>,
  storage: Storage | undefined = safeStorage(),
): Promise<void> {
  void forgetShell();
  clearModes();
  await Promise.all([stores.unsure.clear(), stores.roster.clear(), stores.meta.clear()]);
  if (!storage) return;
  const doomed: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(OPERATOR_PREFIX)) doomed.push(key);
  }
  if (PUBLIC_TYPES.includes(target)) doomed.push(...SCOPE_KEYS);
  for (const key of doomed) storage.removeItem(key);
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
