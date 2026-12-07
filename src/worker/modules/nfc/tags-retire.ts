import type { z } from 'zod';
import type { RetiredTagsSchema, RetireTagsSchema } from '../../../shared/contracts/nfc-tags.ts';
import { grant } from '../../platform/authority.ts';
import { inList } from '../../platform/authority-expr.ts';
import { ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';
import {
  activeRemaining,
  activeToRetire,
  type RetireSelection,
  tagsKnown,
} from './repo-tags-retire.ts';
import { commitTag } from './tags.ts';

/** Tags one call retires: one D1 batch, one commit. A caller repeats until `remaining` is 0. */
export const RETIRE_CHUNK = 100;
/** `inList` takes at most 20 values. */
const SLICE = 20;

/** A session holding `scanning:manage`, or a key holding `nfc:keys` (which stands for `org:manage`). */
export function retireAuthorityOf(authority: TenantPassWrite): TenantPassWrite {
  if (authority.kind === 'api_key' && authority.scope !== 'nfc:keys') throw new ForbiddenError();
  return authority;
}

/**
 * Retires the next chunk of the selection. Bindings end as a single retire ends them. Repeating the call
 * is safe: retired tags are not selected again, and what a killed call did not commit is still selected.
 */
export async function retireTags(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  input: z.infer<typeof RetireTagsSchema>,
): Promise<z.infer<typeof RetiredTagsSchema>> {
  const { orgId, mode } = authority;
  const sel: RetireSelection =
    'keyedBy' in input ? { keyedBy: input.keyedBy } : { tagIds: [...new Set(input.tagIds)] };
  // Ids that are not this org's tags in this mode are not found; they retire nothing.
  let notFound: number | undefined;
  if ('tagIds' in sel) {
    const known = await tagsKnown(ctx.env.DB, orgId, mode, sel.tagIds);
    if (known === 0) throw new NotFoundError('Tag not found.', 'TAG_NOT_FOUND');
    notFound = sel.tagIds.length - known;
  }
  const ids = await activeToRetire(ctx.env.DB, orgId, mode, sel, RETIRE_CHUNK);
  if (ids.length > 0) {
    const g = grant(ctx, {
      purpose: 'org_mode.nfc.tag.bulk_retire',
      principal: tenantPrincipal(authority),
      checks: capabilityChecks(authority),
      codes: {},
      tables: ['nfc_tags', 'tag_bindings'],
    });
    const now = ctx.clock.now();
    const by = authority.kind === 'session' ? authority.userId : `k:${authority.keyId}`;
    for (let i = 0; i < ids.length; i += SLICE) {
      const slice = inList(ids.slice(i, i + SLICE));
      g.joined('tag_bindings', {
        via: 'tag_id',
        where: { tag_id: slice, ended_at: null },
        set: { ended_at: now, ended_by_type: 'user', ended_by: by, end_cause: 'tag_retired' },
      });
      g.update('nfc_tags', {
        set: { status: 'retired', status_at: now },
        where: { id: slice, status: 'active' },
      });
    }
    grantedAudit(g, ctx, {
      orgId,
      actorType: authority.kind === 'session' ? 'user' : 'api_key',
      actorId: authority.kind === 'session' ? authority.userId : authority.keyId,
      action: 'tag.bulk_retired',
      targetType: 'org',
      targetId: orgId,
      detail: {
        ...('keyedBy' in sel ? { keyedBy: sel.keyedBy } : {}),
        count: ids.length,
        tagIds: ids,
      },
    });
    await commitTag(g);
  }
  return {
    retired: ids.length,
    remaining: await activeRemaining(ctx.env.DB, orgId, mode, sel),
    ...(notFound ? { notFound } : {}),
  };
}
