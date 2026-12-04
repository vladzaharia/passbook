/** A platform sign-in or account-linking setting (`auth.*`, `oidc.*`) decides who gets in: a person's change, never a key's. */
export function changesSignIn(values: unknown): boolean {
  return (
    typeof values === 'object' &&
    values !== null &&
    Object.keys(values).some((key) => key.startsWith('auth.') || key.startsWith('oidc.'))
  );
}

/** Settings whose change deletes data in every organization on the default: a person's call, never a key's. */
const deletesData = (key: string) => key.startsWith('retention.') || key === 'sandbox.purgeDays';

/**
 * Settings that weaken security when they change: data kept less or exposed more, the PIN-only door given up,
 * request bodies logged, or the contact addresses people are told to trust. A save naming one asks a fresh sign-in.
 */
export function weakensSecurity(values: unknown): boolean {
  if (typeof values !== 'object' || values === null) return false;
  const v = values as Record<string, unknown>;
  return (
    Object.keys(v).some((k) => deletesData(k) || k === 'support.email' || k === 'privacy.email') ||
    ('scan.pinOnly' in v && v['scan.pinOnly'] !== true) ||
    ('requestLog.bodies' in v && v['requestLog.bodies'] !== false)
  );
}

/** The Enterprise quote guide and cost model set the floor and the margin the quote guardrails hold: a person's change, with a step-up. */
export function changesQuoteGuide(values: unknown): boolean {
  return (
    typeof values === 'object' &&
    values !== null &&
    Object.keys(values).some((k) => k === 'billing.quoteGuide' || k === 'billing.costModel')
  );
}

/** `key.unless` of the platform settings save: refuse unless the body provably names no sign-in or data-deleting key. */
export const needsPerson = (body: Record<string, unknown> | null): boolean =>
  body === null ||
  (body.values !== undefined &&
    (typeof body.values !== 'object' ||
      body.values === null ||
      changesSignIn(body.values) ||
      changesQuoteGuide(body.values) ||
      Object.keys(body.values).some(deletesData)));
