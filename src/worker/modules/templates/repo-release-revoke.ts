import type { Check } from '../../platform/authority-checks.ts';
import { exists } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { TemplateAuthority } from './access.ts';
import { missingRelease } from './releases-domain.ts';
import { keyChecks } from './repo-grant-checks.ts';
import { templateGrant } from './repo-grants.ts';
import { releaseChanged } from './repo-release-write.ts';
import type { ReleaseRow } from './repo-releases.ts';

/** The release is an approved one of the actor's org and scope that is not withdrawn yet. */
const revocable = (r: ReleaseRow): Check => ({
  reason: 'lineage',
  ok: (b) => `EXISTS (SELECT 1 FROM template_releases r
    WHERE r.id = ${b.bind(r.id)} AND r.template_id = ${b.bind(r.templateId)} AND r.org_id = a.org_id
      AND r.mode = ${b.bind(r.mode)} AND r.provider = ${b.bind(r.provider)} AND r.source = 'approved'
      AND NOT EXISTS (SELECT 1 FROM template_release_revocations x WHERE x.release_id = r.id))`,
});

/** Withdraws a release as a rollback target: the row and its audit entry commit together or not at all. */
export async function writeRevocation(
  ctx: ServiceContext,
  authority: TemplateAuthority,
  release: ReleaseRow,
  reason: string,
  now: number,
): Promise<void> {
  if (!release.orgId) throw missingRelease();
  const g = templateGrant(ctx, authority, 'revoke', {
    target: release.id,
    codes: { lineage: 'TEMPLATE_RELEASE_CONFLICT' },
    checks: [revocable(release), ...keyChecks(authority.kind)],
  });
  const actorId = authority.kind === 'api_key' ? authority.keyId : authority.userId;
  g.insertSelect(
    'template_release_revocations',
    ['release_id', 'actor_id', 'reason', 'created_at'],
    [release.id, actorId, reason, now],
    { returning: ['release_id'] },
  );
  g.add(
    grantedAudit(
      g,
      ctx,
      {
        orgId: release.orgId,
        actorType: authority.kind === 'api_key' ? 'api_key' : 'user',
        actorId,
        action: 'template.release_revoke',
        targetType: 'template',
        targetId: release.templateId,
        detail: {
          releaseId: release.id,
          version: release.version,
          mode: release.mode,
          provider: release.provider,
          reason,
        },
      },
      [exists('template_release_revocations', { release_id: release.id })],
    ),
  );
  const [inserted] = await g.commit();
  if ((inserted?.results.length ?? 0) !== 1) throw releaseChanged();
}
