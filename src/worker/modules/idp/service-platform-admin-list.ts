import type { PlatformAdminMember } from '../../../shared/contracts/idp-access.ts';
import type { Actor } from '../../platform/actor.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { configuredNames } from '../auth/service.ts';
import { idpClient, idpConfigured } from './client.ts';
import { idpCodeOf } from './errors.ts';
import {
  adminMembers,
  adminSubjects,
  owedRemovals,
  peopleOfSubjects,
} from './repo-platform-admin.ts';
import { writeCtx } from './service-platform-admin.ts';

const ROLE = 'platform_admin';
const PAGE = 100;

/**
 * Live admins a page at a time (`cursor` is the offset), plus, on the first page only, accounts Polaris ID lists in
 * the group that PassBook has no grant for (read-only dry run): one binding call per list, never one per page.
 */
export async function listPlatformAdmins(
  ctx: ServiceContext,
  actor: Actor,
  cursor?: string,
): Promise<{ items: PlatformAdminMember[]; nextCursor: string | null }> {
  const db = ctx.env.DB;
  const offset = cursor === undefined ? 0 : Number(cursor);
  if (!Number.isSafeInteger(offset) || offset < 0)
    throw new ValidationError('Invalid cursor.', [], 'VALIDATION');
  const pins = configuredNames(ctx.env, 'OIDC_PLATFORM_ADMIN_SUBJECTS');
  const rows = await adminMembers(db, PAGE + 1, offset);
  const items: PlatformAdminMember[] = rows.slice(0, PAGE).map((m) => ({
    subject: m.subject,
    userId: m.user_id,
    name: m.name,
    email: m.email,
    pinned: pins.includes(m.subject),
    source: 'passbook',
    createdAt: m.created_at,
    pending: false,
  }));
  const nextCursor = rows.length > PAGE ? String(offset + PAGE) : null;
  if (offset > 0 || !idpConfigured(ctx.env)) return { items, nextCursor };
  try {
    const snap = await idpClient(ctx.env, ctx.log).snapshot({
      ...writeCtx(ctx, actor, 'platform_admin_read'),
      dryRun: true,
    });
    const known = new Set(await adminSubjects(db));
    // Revoked in PassBook, still in the group: the removal is owed, so Confirm is not offered.
    const owed = new Set((await owedRemovals(db)).map((r) => r.subject));
    const extra = (snap.roles[ROLE]?.members ?? [])
      .filter((m) => !known.has(m.subject))
      .slice(0, PAGE);
    const people = await peopleOfSubjects(
      db,
      extra.map((m) => m.subject),
    );
    for (const m of extra)
      items.push({
        subject: m.subject,
        userId: people.get(m.subject)?.userId ?? null,
        name: people.get(m.subject)?.name ?? null,
        email: people.get(m.subject)?.email ?? null,
        pinned: pins.includes(m.subject),
        source: 'polaris_id',
        createdAt: null,
        pending: owed.has(m.subject),
      });
  } catch (error) {
    ctx.log.warn('idp.platform_admin_snapshot', { code: idpCodeOf(error) ?? 'IDP_UNAVAILABLE' });
  }
  return { items, nextCursor };
}
