import type { ScreenArtKind } from '../../../shared/contracts/screen-art.ts';
import { grant } from '../../platform/authority.ts';
import { exists } from '../../platform/authority-cond.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { authorityDenied } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import type { ScreenArtStore } from './ports.ts';
import * as repo from './repo.ts';
import { insertStatement } from './repo-write.ts';

/** The D1 and R2 store: SQL lives in repo files, the object bucket is touched only here. */
export function createScreenArtStore(ctx: ServiceContext): ScreenArtStore {
  const db = ctx.env.DB;
  const bucket = ctx.env.BUCKET;
  return {
    artKey: (orgId: string, id: string, kind: ScreenArtKind) =>
      `orgs/${orgId}/screen-art/${id}.${kind === 'mark' ? 'png' : 'webp'}`,
    countActive: (orgId, kind) => repo.countActive(db, orgId, kind),
    findBySha: (orgId, kind, shas) => repo.findBySha(db, orgId, kind, shas),
    isBlocked: (orgId, shas) => repo.isBlocked(db, orgId, shas),
    activeBySha: (orgId, shas) => repo.activeBySha(db, orgId, shas),
    markReconcile: (orgId) => repo.markReconcile(db, orgId, ctx.clock.now()),
    async putObject(key, bytes, contentType) {
      await bucket.put(key, bytes, { httpMetadata: { contentType } });
    },
    async deleteObject(key) {
      await bucket.delete(key);
    },
    async insertCapped(row, cap, audit, authority) {
      if (!authority) throw authorityDenied('actor');
      const g = grant(ctx, {
        purpose: 'org.screen_art.upload',
        principal: tenantPrincipal(authority),
        checks: capabilityChecks(authority),
        tables: ['org_screen_art'],
      });
      const inserted = insertStatement(g, row, cap);
      grantedAudit(
        g,
        ctx,
        {
          orgId: row.orgId,
          actorType: audit.actor.type,
          actorId: audit.actor.id,
          action: 'screen_art.upload',
          targetType: 'screen_art',
          targetId: row.id,
          detail: {
            kind: audit.kind,
            sha: audit.sha,
            inputSha: audit.inputSha,
            width: audit.width,
            height: audit.height,
            bytes: audit.bytes,
          },
        },
        [exists('org_screen_art', { id: row.id })],
      );
      let results: Awaited<ReturnType<typeof g.commit>>;
      try {
        results = await g.commit();
      } catch (error) {
        if (classifyD1Error(error)?.kind === 'unique') return { status: 'exists' };
        throw error;
      }
      if (!(results[g.indexOf(inserted)]?.results ?? []).length) return { status: 'lost' };
      const stored = await repo.artById(db, row.orgId, row.id);
      if (!stored) return { status: 'lost' };
      return { status: 'inserted', art: stored.art };
    },
  };
}
