import { ORG_SSO_TXT_LABEL, ORG_SSO_TXT_PREFIX } from '../../../shared/contracts/org-sso.ts';
import { dohTxtResolver, type TxtResolver } from '../../platform/doh-txt.ts';

/** Tests set `resolver`; production uses DNS over HTTPS. */
export const dnsSeam: { resolver?: TxtResolver } = {};

export const txtName = (domain: string) => `${ORG_SSO_TXT_LABEL}.${domain}`;
export const txtValue = (token: string) => `${ORG_SSO_TXT_PREFIX}${token}`;

export type DomainCheck = 'ok' | 'absent' | 'error';

/**
 * Looks the proof record up. `ok`: a TXT record with the token. `absent`: the resolver answered and it is not there
 * (no name, no records or other values). `error`: the resolver could not answer; says nothing about the domain.
 */
export async function checkDomain(domain: string, token: string): Promise<DomainCheck> {
  const resolver = dnsSeam.resolver ?? dohTxtResolver();
  let records: string[];
  try {
    records = await resolver.txt(txtName(domain), AbortSignal.timeout(5000));
  } catch {
    // A failing resolver carries nothing about the domain: the caller counts it against the 50 h window and logs it.
    return 'error';
  }
  return records.some((r) => r.trim() === txtValue(token)) ? 'ok' : 'absent';
}
