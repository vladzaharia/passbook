import { SCIM_GROUP_SCHEMA, SCIM_USER_SCHEMA } from '../../../shared/contracts/org-scim.ts';
import type { LinkRow } from './repo.ts';

const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const CONTENT_TYPE = 'application/scim+json; charset=utf-8';
const iso = (ms: number) => new Date(ms).toISOString();

export const MAX_PAGE = 200;

export const userResource = (orgId: string, l: LinkRow) => ({
  schemas: [SCIM_USER_SCHEMA],
  id: l.scim_id,
  ...(l.external_id ? { externalId: l.external_id } : {}),
  userName: l.email,
  ...(l.display_name ? { displayName: l.display_name } : {}),
  emails: [{ value: l.email, primary: true }],
  active: l.active === 1,
  meta: {
    resourceType: 'User',
    created: iso(l.created_at),
    lastModified: iso(l.updated_at),
    location: `/scim/orgs/${orgId}/v2/Users/${l.scim_id}`,
  },
});

export const groupResource = (orgId: string, l: LinkRow) => ({
  schemas: [SCIM_GROUP_SCHEMA],
  id: l.scim_id,
  ...(l.external_id ? { externalId: l.external_id } : {}),
  displayName: l.display_name,
  members: (JSON.parse(l.members) as string[]).map((value) => ({ value })),
  meta: {
    resourceType: 'Group',
    created: iso(l.created_at),
    lastModified: iso(l.updated_at),
    location: `/scim/orgs/${orgId}/v2/Groups/${l.scim_id}`,
  },
});

export const listResponse = (resources: readonly object[], total: number, startIndex: number) => ({
  schemas: [LIST_SCHEMA],
  totalResults: total,
  startIndex,
  itemsPerPage: resources.length,
  Resources: resources,
});

export const scimJson = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': CONTENT_TYPE, 'cache-control': 'private, no-store' },
  });

/** `userName eq "x"` (and the same for `externalId` and `displayName`): the only filter directories need. */
export function eqFilter(
  filter: string | undefined,
  allowed: Record<string, 'email' | 'external_id' | 'display_name'>,
): { column: 'email' | 'external_id' | 'display_name'; value: string } | null | 'invalid' {
  if (!filter) return null;
  const m = /^\s*(\w+)\s+eq\s+"([^"]{1,254})"\s*$/i.exec(filter);
  const column = m?.[1] ? allowed[m[1]] : undefined;
  return m?.[2] && column ? { column, value: m[2] } : 'invalid';
}

export function pageOf(startIndex: unknown, count: unknown) {
  const start = Math.max(Number.parseInt(String(startIndex ?? '1'), 10) || 1, 1);
  const limit = Math.min(Math.max(Number.parseInt(String(count ?? '100'), 10) || 0, 0), MAX_PAGE);
  return { start, offset: start - 1, limit };
}
