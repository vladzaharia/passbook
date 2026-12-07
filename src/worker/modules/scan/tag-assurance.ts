import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import type { ScanTag } from '../../../shared/contracts/nfc-tags.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { UID_SYSTEM } from '../nfc/systems/uid.ts';
import { gatherLayers, mergeAcceptedLayers, orgCodesOf, passCodesWith } from './accepted.ts';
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

type Fit = 'ok' | 'low' | 'unreadable';
type OrgLayer = Parameters<typeof passCodesWith>[1];

/** Whether a tag may admit on, or bind to, the candidate by its release, with the org default already read. */
export function tagFitWith(ctx: ServiceContext, c: Candidate, tag: Assurance, org: OrgLayer): Fit {
  const set = passCodesWith(c, org);
  if (!set) {
    ctx.log.warn('scan.tag_refused', { orgId: c.pass.orgId, code: 'TAG_TEMPLATE_UNREADABLE' });
    return 'unreadable';
  }
  return levelAllows(set.kinds, tag) ? 'ok' : 'low';
}

export async function tagFit(
  ctx: ServiceContext,
  c: Candidate,
  tag: Assurance = UID_SYSTEM.assurance,
): Promise<Fit> {
  return tagFitWith(ctx, c, tag, await orgCodesOf(ctx, c.pass.orgId));
}

/** The door's check for one candidate (D4): this pass's side and this door's side, the org only where neither holds a set. */
export function candidateTakesTagAtWith(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
  tag: Assurance,
  org: OrgLayer,
): boolean {
  const layers = gatherLayers(actor, c, org);
  if (!layers) {
    ctx.log.warn('scan.tag_refused', { orgId: c.pass.orgId, code: 'TAG_TEMPLATE_UNREADABLE' });
    return false;
  }
  return levelAllows(mergeAcceptedLayers(layers).kinds, tag);
}

export async function candidateTakesTagAt(
  ctx: ServiceContext,
  actor: ScanActor,
  c: Candidate,
  tag: Assurance,
): Promise<boolean> {
  return candidateTakesTagAtWith(ctx, actor, c, tag, await orgCodesOf(ctx, c.pass.orgId));
}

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
  const low: Candidate[] = [];
  for (const c of found)
    if (accepts(actor, c.pass) && (await tagFit(ctx, c, tag)) === 'low') low.push(c);
  return low
    .map(
      (c) =>
        c.pass.displayTitle ?? resolveCandidateReadTemplates(c)?.active.manifest.name ?? 'Pass',
    )
    .slice(0, MAX_SKIPPED);
}
