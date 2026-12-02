import { inputFields } from '../../../shared/issuing/fields.ts';
import { getVersion } from '../templates/repo.ts';

const canon = (key: string) => key.replace(/[^a-z]/gi, '').toLowerCase();
const LAST = ['lastname', 'surname', 'familyname'];
const PHONE = ['phone', 'phonenumber', 'mobile', 'cell'];
const EMAIL = ['email', 'emailaddress'];

type Inputs = Parameters<typeof inputFields>[0];

/** The same rule over a manifest already in hand: no read. */
export function inputsHaveLookupRoles(inputs: Inputs): boolean {
  const keys = inputFields(inputs).map((f) => canon(f.key));
  const has = (names: readonly string[]) => keys.some((k) => names.includes(k));
  return has(EMAIL) || (has(LAST) && has(PHONE));
}

/** Find me indexes only a template that asks for last name + phone, or an email (K-D7). */
export async function templateHasLookupRoles(
  db: D1Database,
  templateId: string,
  version: string,
  seen?: Map<string, boolean>,
): Promise<boolean> {
  const at = `${templateId}\n${version}`;
  const known = seen?.get(at);
  if (known !== undefined) return known;
  const row = await getVersion(db, templateId, version);
  const ok = inputsHaveLookupRoles(row?.manifest.inputs);
  seen?.set(at, ok);
  return ok;
}
