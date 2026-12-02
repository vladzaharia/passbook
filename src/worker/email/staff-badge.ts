import { SCAN_BADGE_COPY } from '../../shared/copy/scan-badges.ts';
import { notice } from './org-closed.ts';

export type BadgeNoticeKind = 'linked' | 'unlinked' | 'pin_reset' | 'pin_set';

const HOLDER: Record<
  BadgeNoticeKind,
  { subject: string; body: (pass: string, org: string) => string }
> = {
  linked: {
    subject: 'Your pass is now a staff badge',
    body: (pass, org) => SCAN_BADGE_COPY.linkedNotice.replace('{name}', pass).replace('{org}', org),
  },
  unlinked: {
    subject: 'Your pass is no longer a staff badge',
    body: (pass, org) => `Your pass ${pass} can no longer sign in to scanning at ${org}.`,
  },
  pin_reset: {
    subject: 'Your badge PIN was reset',
    body: (_pass, org) =>
      `An admin at ${org} reset your badge PIN. Set a new one in your account to sign in at High.`,
  },
  pin_set: {
    subject: 'Your badge PIN was set',
    body: (_pass, org) =>
      `The badge PIN for your staff sign-in at ${org} was set or changed. If this was not you, tell an admin.`,
  },
};

const ADMIN: Record<BadgeNoticeKind, { subject: string; body: (staff: string) => string }> = {
  linked: {
    subject: 'Staff badge linked',
    body: (staff) =>
      `A pass was linked to ${staff} as a badge. Check Activity if this was not expected.`,
  },
  unlinked: {
    subject: 'Staff badge unlinked',
    body: (staff) => `A badge was unlinked from ${staff}. They are signed out of every scanner.`,
  },
  pin_reset: {
    subject: 'Badge PIN reset',
    body: (staff) => `The badge PIN of ${staff} was reset. They are signed out of every scanner.`,
  },
  pin_set: {
    subject: 'Badge PIN set',
    body: (staff) =>
      `${staff} set a badge PIN. They are signed out of every scanner. Check Activity if this was not expected.`,
  },
};

/** To the holder of a pass linked, unlinked or whose badge PIN was reset. */
export const badgeHolderEmail = (base: string, kind: BadgeNoticeKind, pass: string, org: string) =>
  notice(base, HOLDER[kind].subject, HOLDER[kind].body(pass, org), org);

/** To every org admin when a staff badge changes. */
export const badgeAdminEmail = (base: string, kind: BadgeNoticeKind, staff: string, org: string) =>
  notice(
    base,
    `${ADMIN[kind].subject} in ${org}`,
    ADMIN[kind].body(staff),
    org,
    ADMIN[kind].subject,
  );
