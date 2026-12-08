import {
  REMOVABLE_CUSTOMER_KEYS,
  REMOVABLE_SCREEN_KEYS,
} from '../../../shared/contracts/scan-settings-patch.ts';

type Doc = Record<string, unknown>;
const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * `{...stored, ...patch}` where a Screen key set to `null` is deleted, not stored. A setup or scanner
 * `display.customer` replaces the stored block (null keys dropped); a session merges it per key
 * (`mergeCustomer`). The schemas allow `null` on Screen keys only, so a door-security field is never removed.
 */
export function applySettingsPatch(
  stored: Doc,
  patch: Doc | undefined,
  mergeCustomer = false,
): Doc {
  if (!patch) return { ...stored };
  const out: Doc = { ...stored, ...patch };
  for (const key of REMOVABLE_SCREEN_KEYS) if (patch[key] === null) delete out[key];
  const display = patch.display;
  const customer = isDoc(display) ? display.customer : undefined;
  if (isDoc(display) && isDoc(customer)) {
    const nulls = REMOVABLE_CUSTOMER_KEYS.filter((key) => customer[key] === null);
    const base =
      mergeCustomer && isDoc(stored.display) && isDoc(stored.display.customer)
        ? stored.display.customer
        : {};
    // Setup and scanner replace the block (deletes applied first); a session merges per key.
    const next: Doc = { ...base, ...customer };
    for (const key of nulls) delete next[key];
    out.display = { ...display, customer: next };
  } else if (mergeCustomer && isDoc(display) && isDoc(stored.display)) {
    out.display = { ...stored.display, ...display };
  }
  return out;
}

/**
 * The session's Screen group that stays under a device's `display`; the rest of the session's
 * `display` is replaced. Undefined when the device sets no `display` object or the session has no group.
 */
export function screenUnder(base: Doc, overrides: Doc): Doc | undefined {
  const under = isDoc(base.display) ? base.display.customer : undefined;
  return isDoc(under) && isDoc(overrides.display) ? under : undefined;
}

/** A device's overrides over the session's settings: the device wins per key, and its `display.customer` sits on the session's Screen group. */
export function withOverrides(base: Doc, overrides: Doc): Doc {
  const out: Doc = { ...base, ...overrides };
  const under = screenUnder(base, overrides);
  const display = overrides.display;
  if (under && isDoc(display))
    out.display = {
      ...display,
      customer: { ...under, ...(isDoc(display.customer) ? display.customer : {}) },
    };
  return out;
}
