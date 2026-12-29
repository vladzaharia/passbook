const key = 'passbook.receipt-entry';
const lifetime = 120_000;

export function clearReceiptEntry() {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Storage may be unavailable in private browsing.
  }
}

export function saveReceiptEntry(locator: string) {
  clearReceiptEntry();
  try {
    sessionStorage.setItem(key, JSON.stringify({ locator, expires: Date.now() + lifetime }));
  } catch {
    // The account can still open sharing directly.
  }
}

export function takeReceiptEntry(): string | null {
  try {
    const raw = sessionStorage.getItem(key);
    clearReceiptEntry();
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const entry = value as { locator?: unknown; expires?: unknown };
    const now = Date.now();
    return typeof entry.locator === 'string' &&
      /^[0-9a-f]{32}$/.test(entry.locator) &&
      typeof entry.expires === 'number' &&
      entry.expires > now &&
      entry.expires <= now + lifetime
      ? entry.locator
      : null;
  } catch {
    clearReceiptEntry();
    return null;
  }
}
