/**
 * A `code` block that links to a template field (03 3.3). DARK: `CODE_FIELD_LINKS` is false until
 * the security review (6S) closes, so the save check still accepts only `link: 'org-site'` and the
 * binder draws nothing from a field. The resolver below is built and tested ahead of it.
 *
 * A link resolves only to an https URL on the org's own site: no credentials, no port, no query or
 * fragment (where tokens and personalization ride), no capability path, no value the print's
 * credential guard knows. Anything else is refused, never rewritten.
 */
import { hasCapability } from '../../../shared/capability-patterns.ts';
import type { Block } from './schema.ts';

/** Why it is false: field links read pass data, and 6S has not yet cleared which fields may feed a link. */
export const CODE_FIELD_LINKS = false;

export const MAX_LINK_LENGTH = 200;

/** `code.link.field`, the template field key a link reads, or undefined for the org-site link. */
export const linkField = (b: Block): string | undefined =>
  b.kind === 'code' && typeof b.link === 'object' ? b.link.field : undefined;

/** The URL a field value links to, or undefined when it is not an https link on the org's site. */
export function resolveCodeLink(
  value: string | undefined,
  o: { orgSite: string | undefined; isCredential: (value: string) => boolean },
): string | undefined {
  const raw = value?.trim();
  if (!raw || raw.length > MAX_LINK_LENGTH || !o.orgSite) return undefined;
  if (o.isCredential(raw) || hasCapability(raw)) return undefined;
  let url: URL;
  let site: URL;
  try {
    url = new URL(raw);
    site = new URL(o.orgSite);
  } catch {
    // Not a URL: the field is not a link. The save check names the field; the print draws no code.
    return undefined;
  }
  if (url.protocol !== 'https:' || site.protocol !== 'https:') return undefined;
  if (url.username || url.password || url.port || url.search || url.hash) return undefined;
  const host = url.hostname.toLowerCase();
  const own = site.hostname.toLowerCase();
  if (!(host === own || host.endsWith(`.${own}`))) return undefined;
  if (hasCapability(url.href)) return undefined;
  return url.href;
}

export interface LinkCheck {
  error: (code: string, message: string, path: string, params?: Record<string, string>) => void;
  fieldCarries: (key: string) => 'scan' | 'lookup' | 'barcode' | undefined;
  knownFields?: ReadonlySet<string> | undefined;
}

/** Save-time check of a field link: a field the template has, that carries no door credential. */
export function linkIssues(
  c: LinkCheck,
  b: Block,
  path: string,
  enabled: boolean = CODE_FIELD_LINKS,
): void {
  const key = linkField(b);
  if (!enabled || key === undefined) return;
  const at = `${path}.link`;
  if (c.knownFields && !c.knownFields.has(key))
    c.error('PAPER_BLOCK_BIND', `The template has no field "${key}".`, at, { name: b.id });
  else if (c.fieldCarries(key))
    c.error('PAPER_BLOCK_CODE', 'A code cannot link to a field that carries a credential.', at, {
      name: b.id,
    });
}
