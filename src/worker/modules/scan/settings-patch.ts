import {
  REMOVABLE_CUSTOMER_KEYS,
  REMOVABLE_SCREEN_KEYS,
} from '../../../shared/contracts/scan-settings-patch.ts';

type Doc = Record<string, unknown>;
const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * `{...stored, ...patch}` where a Screen key set to `null` is deleted, not stored. A `display.customer`
 * that carries a `null` merges onto the stored customer block key by key; without one it replaces
 * it, as before; a session always merges (`mergeCustomer`). The schemas allow `null` on Screen keys only, so a door-security field is never removed.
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
    if (mergeCustomer || nulls.length > 0) {
      const base =
        isDoc(stored.display) && isDoc(stored.display.customer) ? stored.display.customer : {};
      const merged: Doc = { ...base, ...customer };
      for (const key of nulls) delete merged[key];
      out.display = { ...display, customer: merged };
    }
  }
  return out;
}

/** A device's overrides over the session's settings: the device wins per key, and its `display.customer` sits on the session's Screen group. */
export function withOverrides(base: Doc, overrides: Doc): Doc {
  const out: Doc = { ...base, ...overrides };
  const under = isDoc(base.display) ? base.display.customer : undefined;
  const display = overrides.display;
  if (isDoc(under) && isDoc(display))
    out.display = {
      ...display,
      customer: { ...under, ...(isDoc(display.customer) ? display.customer : {}) },
    };
  return out;
}
