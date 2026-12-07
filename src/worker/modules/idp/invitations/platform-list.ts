import type { PlatformInvitation } from '../../../../shared/contracts/platform-invitations.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { platformInviteOf } from './platform-resolve.ts';
import { listPlatform, type PlatformRow, type PlatformState } from './repo-platform.ts';
import { platformOrg, platformOrgs } from './repo-platform-row.ts';

const DAY = 24 * 60 * 60 * 1000;
const LISTED_FOR = 30 * DAY;
const LIST_LIMIT = 200;

export function dto(row: PlatformRow, now: number): PlatformInvitation {
  const invite = platformInviteOf(row, now);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    groups: invite?.groups ?? [],
    developer: row.developer === 1,
    support: row.support === 1,
    personal: row.personal === 1,
    platformAdmin: row.platform_admin === 1,
    org: platformOrg(row),
    orgs: platformOrgs(row),
    state: invite?.state ?? 'revoked',
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at,
    revokedAt: row.revoked_at,
    createdBy: {
      kind: row.created_by_key ? 'key' : 'user',
      id: row.created_by_key ?? row.created_by_user ?? '',
      name: row.creator_name,
    },
  };
}

export async function listPlatformInvitations(
  ctx: ServiceContext,
  q: { state?: PlatformState; cursor?: string; limit?: number } = {},
): Promise<{ items: PlatformInvitation[]; nextCursor: string | null }> {
  const now = ctx.clock.now();
  const limit = Math.min(q.limit ?? LIST_LIMIT, LIST_LIMIT);
  const [createdAt, id] = (q.cursor ?? '').split('.');
  const after =
    createdAt && id && /^\d+$/.test(createdAt) ? { createdAt: Number(createdAt), id } : undefined;
  const rows = await listPlatform(ctx.env.DB, {
    since: now - LISTED_FOR,
    limit: limit + 1,
    now,
    ...(q.state && { state: q.state }),
    ...(after && { after }),
  });
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    items: page.map((row) => dto(row, now)),
    nextCursor: rows.length > limit && last ? `${last.created_at}.${last.id}` : null,
  };
}
