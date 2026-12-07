import type { z } from 'zod';
import type {
  CreateStaffBadgeSchema,
  StaffBadgePreviewQuerySchema,
  StaffBadgePreviewSchema,
} from '../../../shared/contracts/scan-badges.ts';
import { maskEmail, normalizeEmail } from '../../../shared/email.ts';
import type { AuthContext } from '../../platform/auth.ts';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { spendOutstandingLinks } from '../passes/linked-delivery.ts';
import { lookupHashOf } from '../passes/scan-code.ts';
import { codeHashOfColumn } from '../passes/scan-code-at-rest.ts';
import { prepareSetup, type SetupIssue, shownOnce } from './badge-setup-issue.ts';
import { audited } from './repo-admin-grant.ts';
import { disownedLinkOf } from './repo-approvals.ts';
import { getBadgePin } from './repo-badge-pin.ts';
import { type BadgePassFacts, badgePassById, badgePassVisibleCheck } from './repo-badge-reads.ts';
import {
  badgeHolderMatches,
  badgeHolderOf,
  badgeHolderSet,
  badgeTags,
  badgeTagsAre,
  otherBadgeHolders,
  passesByMember,
} from './repo-staff-badge-admin.ts';
import {
  addStaffBadgeLink,
  addStaffBadgeTag,
  classifyBadgeLinkError,
  findStaffBadge,
} from './repo-staff-badges.ts';
import {
  actor,
  authorized,
  badgeDto,
  badgeGrant,
  type Session,
  type StaffBadge,
} from './staff-admin-badges.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';

type CreateStaffBadge = z.infer<typeof CreateStaffBadgeSchema>;

const passNotFound = () => new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
const tagsChanged = () =>
  new ConflictError(
    'The tags on this pass changed. Review them and link again.',
    'BADGE_TAGS_CHANGED',
  );
const sameIds = (a: readonly string[], b: readonly string[]) => {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((id) => set.has(id));
};

/** What a link would take in: the pass and the tags bound on it and its owner. No write. */
export async function previewBadge(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  query: z.infer<typeof StaffBadgePreviewQuerySchema>,
): Promise<z.infer<typeof StaffBadgePreviewSchema>> {
  const { authority } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const { passId, templateId, memberId } = query;
  const input = passId ? { passId } : templateId && memberId ? { templateId, memberId } : null;
  if (!input) throw new ValidationError('Name a pass, or a template and a member number.');
  const { id } = await passOf(ctx, authority, input);
  const holder = await holderOf(ctx, authority, staffId, id);
  return {
    passId: id,
    tags: await badgeTags(ctx.env.DB, orgId, authority.mode, id),
    holderEmailMasked: holder.email ? maskEmail(holder.email) : null,
    holderMismatch: holder.mismatch,
  };
}

/**
 * The pass's claimed holder email (none while a transfer is staged) and whether the person's other
 * active badges are on a different one. A read for the preview and the early refusal; the link's batch
 * checks the same again.
 */
async function holderOf(
  ctx: ServiceContext,
  authority: Session,
  staffId: string,
  passId: string,
): Promise<{ email: string | null; mismatch: boolean }> {
  const { orgId, mode } = authority;
  const row = await badgeHolderOf(ctx.env.DB, orgId, mode, passId);
  const email = row && !row.pending && row.email?.trim() ? row.email : null;
  if (!email) return { email: null, mismatch: false };
  const mine = normalizeEmail(email);
  const others = await otherBadgeHolders(ctx.env.DB, orgId, mode, staffId, passId);
  return { email, mismatch: others.some((o) => normalizeEmail(o) !== mine) };
}

/**
 * The one visible pass a body names in the caller's org and mode: by id, or by template and member
 * number (two or more is ambiguous). A voided, removed or other-mode pass is not found.
 */
async function passOf(
  ctx: ServiceContext,
  authority: Session,
  input: { passId: string } | { templateId: string; memberId: string },
): Promise<BadgePassFacts> {
  const { orgId, mode } = authority;
  let id: string | undefined;
  if ('passId' in input) id = input.passId;
  else {
    const hash = await lookupHashOf(input.memberId);
    const ids = await passesByMember(ctx.env.DB, orgId, mode, input.templateId, hash);
    if (ids.length > 1)
      throw new ConflictError(
        'More than one pass has that member number. Link by pass.',
        'BADGE_PASS_AMBIGUOUS',
      );
    [id] = ids;
  }
  const facts = id ? await badgePassById(ctx.env.DB, orgId, mode, id) : null;
  if (!facts) throw passNotFound();
  if (!facts.visible) {
    // A staged transfer hides the pass from F8 but is "not claimed", not "not found".
    const held = await badgeHolderOf(ctx.env.DB, orgId, mode, facts.id);
    if (!held?.pending || !held.live) throw passNotFound();
  }
  return facts;
}

/** A pass whose holder said "Not me" is linked again only after its code is rotated: the old static code is dead then. */
async function refuseDisowned(ctx: ServiceContext, passId: string): Promise<void> {
  const link = await disownedLinkOf(ctx.env.DB, passId);
  if (!link) return;
  const now = link.scanCode ? await codeHashOfColumn(link.scanCode) : null;
  if (link.codeHash === null || link.codeHash === now)
    throw new ConflictError(
      'The holder said an approval was not them. Rotate the pass code, then link it again.',
      'BADGE_PASS_DISOWNED',
    );
}

const noHolder = () =>
  new ConflictError(
    'The pass has no claimed holder email. The holder claims it first.',
    'BADGE_PASS_NO_HOLDER',
  );
const holderMismatch = () =>
  new ConflictError(
    "The pass's holder is not the holder of this person's other badges.",
    'BADGE_HOLDER_MISMATCH',
  );

function linkRefused(error: unknown): never {
  // The batch's own holder refusals carry the grant's generic text: say the real one.
  if (error instanceof AppError && error.code === 'BADGE_PASS_NO_HOLDER') throw noHolder();
  if (error instanceof AppError && error.code === 'BADGE_HOLDER_MISMATCH') throw holderMismatch();
  const refusal = classifyBadgeLinkError(error);
  if (refusal === 'pass_linked')
    throw new ConflictError('That pass is already a staff badge.', 'BADGE_PASS_LINKED');
  if (refusal === 'staff_limit')
    throw new ConflictError('This person has 3 badges. Unlink one first.', 'BADGE_LIMIT');
  if (refusal === 'not_in_org') throw passNotFound();
  throw error;
}

/**
 * Links a pass as a badge with exactly the bound tags the admin was shown, and records those bindings:
 * only they count as the badge (0451), so a tag bound later, or a later owner's, needs a new link.
 * Sign-ins end.
 */
export async function linkBadge(
  ctx: ServiceContext,
  auth: AuthContext,
  orgId: string,
  staffId: string,
  input: CreateStaffBadge,
): Promise<StaffBadge & SetupIssue> {
  const { authority, staff } = await authorized(ctx, auth, orgId, staffId, 'org:manage');
  const pass = await passOf(ctx, authority, input);
  const passId = pass.id;
  const holder = await holderOf(ctx, authority, staffId, passId);
  if (!holder.email) throw noHolder();
  if (holder.mismatch) throw holderMismatch();
  await refuseDisowned(ctx, passId);
  const tags = await badgeTags(ctx.env.DB, orgId, authority.mode, passId);
  const tagIds = tags.map((t) => t.id);
  const accepted = [...new Set(input.acceptedTags ?? [])];
  if ((input.acceptedTags === undefined && tags.length > 0) || !sameIds(accepted, tagIds))
    throw tagsChanged();
  const id = ctx.ids.id();
  const now = ctx.clock.now();
  // The link the pass already has out (the issuance mail) is spent first: a grant cannot write this
  // org-less table, and a spend that outlives a refused link is harmless on an unlinked pass.
  await spendOutstandingLinks(ctx, passId);
  // A person who already has a badge PIN needs no code: none is made or stored (`setup: null`).
  // A Test link never reads the Live PIN: it always gets a code, so nothing about Live state shows.
  const hasPin =
    authority.mode === 'live' && (await getBadgePin(ctx.env.DB, orgId, staffId))?.setAt != null;
  const setup = hasPin
    ? null
    : await prepareSetup(ctx, { orgId, badgeId: id, staffId, issuedByUserId: authority.userId });
  const g = badgeGrant(
    ctx,
    'org_mode.scan.badge.link',
    authority,
    staffId,
    ['scan_staff_badges', 'scan_staff_badge_tags'],
    [
      badgeHolderSet(passId),
      badgeHolderMatches(passId, staffId),
      badgeTagsAre(passId, accepted),
      badgePassVisibleCheck(passId, pass.credentialGeneration, pass.lifecycleGeneration),
    ],
  );
  addStaffBadgeLink(g, {
    id,
    staffId,
    passId,
    createdByUserId: authority.userId,
    now,
    ...(setup ? { setup: setup.columns } : {}),
  });
  for (const bindingId of accepted) addStaffBadgeTag(g, { badgeId: id, bindingId, now });
  g.add(
    audited(g, ctx, {
      orgId,
      ...actor(authority),
      action: 'scan_staff.badge_link',
      targetType: 'scan_staff',
      targetId: staffId,
      detail: { badgeId: id, passId, tagIds, old: null, new: 'active' },
    }),
  );
  try {
    await g.commit();
  } catch (error) {
    linkRefused(error);
  }
  // A link used between the first spend and the grant saw an unlinked pass: spend again, now linked.
  await spendOutstandingLinks(ctx, passId);
  const row = await findStaffBadge(ctx.env.DB, orgId, id);
  // Ended by a concurrent unlink, transfer or identity move between the commit and this read.
  if (!row)
    throw new ConflictError('The badge changed while it was saved. Reload it.', 'BADGE_LINK_LOST');
  // A person with a code to type gets the invite; one who already has a PIN needs no setup, so the
  // holder hears of the link as before. Admins always read "linked".
  const base = { orgId, mode: authority.mode, staffName: staff.name, staffId };
  if (setup) {
    await mailBadgeNotice(ctx, {
      ...base,
      kind: 'invite',
      passIds: [passId],
      badgeIds: { [passId]: id },
      admins: false,
    });
    await mailBadgeNotice(ctx, { ...base, kind: 'linked', passIds: [], aboutPassId: passId });
  } else {
    await mailBadgeNotice(ctx, { ...base, kind: 'linked', passIds: [passId] });
  }
  // No code: the expiry reads as now, so a client sees it as already past.
  return {
    ...badgeDto(row),
    tags,
    ...(setup ? shownOnce(setup) : { setupCode: null, setupExpiresAt: null }),
  };
}
