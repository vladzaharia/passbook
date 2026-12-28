import { clearReceiptEntry, saveReceiptEntry } from './receipt-entry.ts';

type Purpose = 'visit' | 'desk';
let held: { purpose: Purpose; locator: string } | undefined;

// Strip before the router computes a login destination. Only an already open account can use it.
export function captureSharingFragment(win: Pick<Window, 'location' | 'history'> = window) {
  const { pathname, hash, search } = win.location;
  if (!hash) return;
  const params = new URLSearchParams(hash.slice(1));
  if (![...params.keys()].some((k) => /^(desk|visit|receipt)$/i.test(k))) return;
  win.history.replaceState(win.history.state, '', pathname + search);
  held = undefined;
  clearReceiptEntry();
  if (pathname.replace(/\/+$/, '') !== '/account' || params.size !== 1) return;
  if (params.has('receipt')) {
    const locator = params.get('receipt');
    if (locator && /^[0-9a-f]{32}$/.test(locator)) saveReceiptEntry(locator);
    return;
  }
  const purpose = params.has('visit') ? 'visit' : 'desk';
  const locator = params.get(purpose);
  if (locator && /^[A-Za-z0-9_-]{43}$/.test(locator)) held = { purpose, locator };
}

export function takeSharingCode(purpose: Purpose) {
  if (held?.purpose !== purpose) return null;
  const { locator } = held;
  held = undefined;
  return locator;
}
