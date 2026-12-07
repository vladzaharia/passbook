import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import type { ScanTag } from '../../../shared/contracts/nfc-tags.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { UID_SYSTEM } from '../nfc/systems/uid.ts';
import { passCodes } from './accepted.ts';
import type { ScanActor } from './actor.ts';
import { type Candidate, candidatesByScopes } from './repo-lookup.ts';
import { ownerPassIds } from './repo-tags-bind.ts';
import { accepts } from './resolve-candidates.ts';
import { resolveCandidateReadTemplates } from './template-read-snapshot.ts';

type Assurance = ScanTag['assurance'];

const MAX_SKIPPED = 8;

/** Whether an effective set of accepted codes takes a tag of this tier. */
export const levelAllows = (kinds: readonly AcceptedCodeKind[], tag: Assurance): boolean =>
  kinds.includes(tag === 'secure' ? 'secure-nfc' : 'basic-nfc');

/** Whether a tag may admit on, or bind to, the candidate by its active release. An unreadable snapshot fails closed. */
export function tagFit(
  ctx: ServiceContext,
  c: Candidate,
  tag: Assurance = UID_SYSTEM.assurance,
): 'ok' | 'low' | 'unreadable' {
  const set = passCodes(c);
  if (!set) {
    ctx.log.warn('scan.tag_refused', { orgId: c.pass.orgId, code: 'TAG_TEMPLATE_UNREADABLE' });
    return 'unreadable';
  }
  return levelAllows(set.kinds, tag) ? 'ok' : 'low';
}

export const candidateTakesTag = (
  ctx: ServiceContext,
  c: Candidate,
  tag: Assurance = UID_SYSTEM.assurance,
): boolean => tagFit(ctx, c, tag) === 'ok';

/** Titles of the owner's live passes this scanner takes and a Basic tag will not open, for the user-fob preview. */
export async function skippedTitles(
  ctx: ServiceContext,
  actor: ScanActor,
  orgId: string,
  mode: 'live' | 'test',
  ownerUserId: string,
  tag: Assurance = UID_SYSTEM.assurance,
): Promise<string[]> {
  const ids = await ownerPassIds(ctx.env.DB, orgId, mode, ownerUserId);
  const found = await candidatesByScopes(
    ctx.env.DB,
    ids.map((passId) => ({ orgId, mode, passId })),
  );
  return found
    .filter((c) => accepts(actor, c.pass) && tagFit(ctx, c, tag) === 'low')
    .map(
      (c) =>
        c.pass.displayTitle ?? resolveCandidateReadTemplates(c)?.active.manifest.name ?? 'Pass',
    )
    .slice(0, MAX_SKIPPED);
}
