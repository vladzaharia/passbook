import { strictEmail } from '../../../shared/email.ts';
import { keyedDigest } from '../../platform/crypto.ts';

/**
 * The Find me index (K-D7): keyed digests of last name + last 4 phone digits and of email. Both are low
 * entropy, so an unkeyed hash would fall to a dictionary. Member numbers use `passes.lookup_hash`.
 */
const LABEL = 'kiosk-lookup.v1';

export type KioskKeyKind = 'name_phone' | 'email';

/** The pass fields a key is made from. Roles for last name and phone come from a2; until then, well-known keys. */
export interface KeyedPass {
  id: string;
  orgId: string;
  mode: 'live' | 'test';
  status: string;
  removedAt: number | null;
  holderEmail: string | null;
  personalization: Record<string, unknown> | null;
}

const FIRST = ['firstname', 'givenname'];
const LAST = ['lastname', 'surname', 'familyname'];
const PHONE = ['phone', 'phonenumber', 'mobile', 'cell'];
const EMAIL = ['email', 'emailaddress'];

const canon = (key: string) => key.replace(/[^a-z]/gi, '').toLowerCase();

function textOf(p: KeyedPass['personalization'], names: readonly string[]): string | null {
  for (const [key, value] of Object.entries(p ?? {}))
    if (names.includes(canon(key)) && typeof value === 'string' && value.trim())
      return value.trim();
  return null;
}

/** Letters only, folded: "De la Cruz" and "delacruz" are one name. */
export const nameKey = (raw: string): string | null =>
  raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}]/gu, '') || null;

export const phoneTail = (raw: string): string | null => {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : null;
};

export const firstNameOf = (p: KeyedPass['personalization']): string | null => textOf(p, FIRST);
export const lastNameOf = (p: KeyedPass['personalization']): string | null => textOf(p, LAST);

const digestOf = (env: object, orgId: string, kind: KioskKeyKind, value: string) =>
  keyedDigest(env, LABEL, `${orgId}\n${kind}\n${value}`);

/** What a typed value means for a kind: its digest, or null when it cannot match anything. */
export async function inputKey(
  env: object,
  orgId: string,
  kind: KioskKeyKind,
  raw: string,
): Promise<string | null> {
  if (kind === 'email') {
    const email = strictEmail(raw);
    return email ? digestOf(env, orgId, kind, email) : null;
  }
  const tail = phoneTail(raw);
  const name = nameKey(raw.replace(/\d/g, ''));
  return tail && name ? digestOf(env, orgId, kind, `${name}\n${tail}`) : null;
}

/** The keys a pass is found by. Only an active, present pass has any. */
export async function keysOfPass(
  env: object,
  pass: KeyedPass,
): Promise<{ kind: KioskKeyKind; key: string }[]> {
  if (pass.status !== 'active' || pass.removedAt !== null) return [];
  const keys: { kind: KioskKeyKind; key: string }[] = [];
  const last = textOf(pass.personalization, LAST);
  const phone = textOf(pass.personalization, PHONE);
  const name = last ? nameKey(last) : null;
  const tail = phone ? phoneTail(phone) : null;
  if (name && tail)
    keys.push({
      kind: 'name_phone',
      key: await digestOf(env, pass.orgId, 'name_phone', `${name}\n${tail}`),
    });
  const emails = new Set(
    [pass.holderEmail, textOf(pass.personalization, EMAIL)]
      .map((e) => (e ? strictEmail(e) : null))
      .filter((e): e is string => e !== null),
  );
  for (const email of emails)
    keys.push({ kind: 'email', key: await digestOf(env, pass.orgId, 'email', email) });
  return keys;
}
