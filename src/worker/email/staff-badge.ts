import { MY_APPROVALS_COPY } from '../../shared/copy/my-approvals.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '../../shared/copy/scan-badges.ts';
import { notice } from './org-closed.ts';

export const BADGE_NOTICE_KINDS = [
  'linked',
  'unlinked',
  'pin_reset',
  'pin_set',
  'pin_not_me',
  'override_not_me',
  'invite',
  'ready',
  'device_moved',
  'google_second_save',
] as const;
export type BadgeNoticeKind = (typeof BADGE_NOTICE_KINDS)[number];

interface HolderCtx {
  base: string;
  pass: string;
  org: string;
  staff: string;
  /** The badge the Set up button opens; no button without it. */
  badgeId?: string | undefined;
}
interface AdminCtx {
  base: string;
  staff: string;
  org: string;
  orgId: string;
  staffId?: string | undefined;
  /** The pass the notice is about, by template name. */
  pass?: string | undefined;
}
type Rendered = { subject: string; html: string; text: string };

/** The holder's Set up route: the badge id only, never a code. */
export const badgeSetupUrl = (base: string, badgeId: string) =>
  `${base}/account/badges/setup?badge=${encodeURIComponent(badgeId)}`;

const setUp = (c: HolderCtx) =>
  c.badgeId ? { href: badgeSetupUrl(c.base, c.badgeId), label: BADGE_SETUP_COPY.setUp } : undefined;

const fill = (text: string, vars: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (m, k: string) => vars[k] ?? m);

const HOLDER: Partial<Record<BadgeNoticeKind, (c: HolderCtx) => Rendered>> = {
  linked: (c) =>
    notice(
      c.base,
      'Your pass is now a staff badge',
      SCAN_BADGE_COPY.linkedNotice.replace('{name}', c.pass).replace('{org}', c.org),
      c.org,
    ),
  invite: (c) =>
    notice(
      c.base,
      fill(BADGE_SETUP_COPY.inviteSubject, { org: c.org }),
      fill(BADGE_SETUP_COPY.inviteLine, { name: c.staff, org: c.org }),
      c.org,
      'Set up your staff badge',
      setUp(c),
      BADGE_SETUP_COPY.inviteFooter,
    ),
  unlinked: (c) =>
    notice(
      c.base,
      'Your pass is no longer a staff badge',
      `Your pass ${c.pass} can no longer sign in to scanning at ${c.org}.`,
      c.org,
    ),
  override_not_me: (c) =>
    notice(
      c.base,
      'Your badge link ended',
      `You said an approval was not you. Your pass ${c.pass} can no longer sign in to scanning at ${c.org}. An admin was told.`,
      c.org,
    ),
  pin_reset: (c) =>
    notice(
      c.base,
      'Your badge PIN was reset',
      fill(BADGE_SETUP_COPY.pinResetLine, { org: c.org }),
      c.org,
      undefined,
      setUp(c),
      BADGE_SETUP_COPY.inviteFooter,
    ),
  pin_set: (c) =>
    notice(
      c.base,
      'Your badge PIN was set',
      `The badge PIN for your staff sign-in at ${c.org} was set or changed. If this was not you, tell an admin.`,
      c.org,
    ),
  device_moved: (c) =>
    notice(
      c.base,
      'Your badge moved to another phone',
      `Your pass ${c.pass} at ${c.org} was added to a new phone. It stops updating on your other phones, and the code there stops working. If this was not you, tell an admin.`,
      c.org,
    ),
  google_second_save: (c) =>
    notice(
      c.base,
      'Your badge stopped working',
      'Your badge was added to a second Google Wallet, so it stopped working. Ask an admin for a new one.',
      c.org,
    ),
};

const adminUrl = (c: AdminCtx) =>
  c.staffId
    ? {
        href: `${c.base}/admin/o/${encodeURIComponent(c.orgId)}/scanning?tab=staff&staffId=${encodeURIComponent(c.staffId)}`,
        label: 'Review badge',
      }
    : undefined;

const ADMIN: Record<
  BadgeNoticeKind,
  { subject: string; body: (c: AdminCtx) => string; link?: boolean }
> = {
  linked: {
    subject: 'Staff badge linked',
    body: (c) =>
      `A pass was linked to ${c.staff} as a badge. Check Activity if this was not expected.`,
  },
  // Admins are not mailed an invite; the entry keeps the record total.
  invite: {
    subject: 'Badge invite sent',
    body: (c) => `The badge invite for ${c.staff} was sent again.`,
  },
  unlinked: {
    subject: 'Staff badge unlinked',
    body: (c) => `A badge was unlinked from ${c.staff}. They are signed out of every scanner.`,
  },
  override_not_me: {
    subject: 'Approval disowned',
    body: (c) =>
      `${c.staff} said an in-person approval was not them. Their badge link ended and their badge PIN was cleared: rotate the pass code before linking it again. Basic NFC tags linked to the badge stay valid after the rotation: unlink them.`,
  },
  pin_reset: {
    subject: 'Badge PIN reset',
    body: (c) => `The badge PIN of ${c.staff} was reset. They are signed out of every scanner.`,
  },
  pin_not_me: {
    subject: 'Badge PIN reported as not theirs',
    body: (c) =>
      [
        fill(BADGE_SETUP_COPY.notMeLine, { name: c.staff }),
        c.pass ? fill(BADGE_SETUP_COPY.notMeBadge, { pass: c.pass }) : '',
      ]
        .filter(Boolean)
        .join(' '),
    link: true,
  },
  device_moved: {
    subject: 'Staff badge moved to a new phone',
    body: (c) =>
      `The badge of ${c.staff} was added to a new phone. Its old phones stopped updating. Check Activity if this was not expected.`,
  },
  google_second_save: {
    subject: 'Staff badge saved to a second Google Wallet',
    body: (c) =>
      `${c.staff}'s badge was saved to a second Google Wallet. Replace its codes to reissue.`,
  },
  pin_set: {
    subject: 'Badge PIN set',
    body: (c) =>
      `${c.staff} set a badge PIN. They are signed out of every scanner. Check Activity if this was not expected.`,
  },
  ready: {
    subject: BADGE_SETUP_COPY.readySubject,
    body: (c) => fill(BADGE_SETUP_COPY.readyLine, { name: c.staff }),
    link: true,
  },
};

/** To the holder of a pass linked, unlinked, invited or whose badge PIN was reset. Null: this kind has no holder notice. */
export const badgeHolderEmail = (kind: BadgeNoticeKind, c: HolderCtx): Rendered | null =>
  HOLDER[kind]?.(c) ?? null;

/** To every org admin when a staff badge changes. */
export const badgeAdminEmail = (kind: BadgeNoticeKind, c: AdminCtx): Rendered =>
  notice(
    c.base,
    `${ADMIN[kind].subject} in ${c.org}`,
    ADMIN[kind].body(c),
    c.org,
    ADMIN[kind].subject,
    ADMIN[kind].link ? adminUrl(c) : undefined,
  );

/** To the Manager whose badge approved an in-person override. Names the action, requester and device, never a code or PIN. */
export const overrideReceiptEmail = (
  base: string,
  input: { line: string; requester: string; overrideId: string },
  org: string,
) =>
  notice(
    base,
    `You approved ${input.line}`,
    MY_APPROVALS_COPY.receiptMail
      .replace('{line}', input.line)
      .replace('{requester}', input.requester)
      .replace('{org}', org),
    org,
    'You approved an override',
    { href: `${base}/account/approvals/${input.overrideId}`, label: SCAN_BADGE_COPY.notMe },
  );
