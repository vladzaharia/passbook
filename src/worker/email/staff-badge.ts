import { MY_APPROVALS_COPY } from '../../shared/copy/my-approvals.ts';
import { SCAN_BADGE_COPY } from '../../shared/copy/scan-badges.ts';
import { notice } from './org-closed.ts';

export type BadgeNoticeKind =
  | 'linked'
  | 'unlinked'
  | 'pin_reset'
  | 'pin_set'
  | 'override_not_me'
  | 'device_moved'
  | 'google_second_save';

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
  override_not_me: {
    subject: 'Your badge link ended',
    body: (pass, org) =>
      `You said an approval was not you. Your pass ${pass} can no longer sign in to scanning at ${org}. An admin was told.`,
  },
  pin_reset: {
    subject: 'Your badge PIN was reset',
    body: (_pass, org) =>
      `An admin at ${org} reset your badge PIN. Set a new one in your account to sign in at High.`,
  },
  device_moved: {
    subject: 'Your badge moved to another phone',
    body: (pass, org) =>
      `Your pass ${pass} at ${org} was added to a new phone. It stops updating on your other phones, and the code there stops working. If this was not you, tell an admin.`,
  },
  google_second_save: {
    subject: 'Your badge stopped working',
    body: () =>
      'Your badge was added to a second Google Wallet, so it stopped working. Ask an admin for a new one.',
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
  override_not_me: {
    subject: 'Approval disowned',
    body: (staff) =>
      `${staff} said an in-person approval was not them. Their badge link ended and their badge PIN was cleared: rotate the pass code before linking it again. Basic NFC tags linked to the badge stay valid after the rotation: unlink them.`,
  },
  pin_reset: {
    subject: 'Badge PIN reset',
    body: (staff) => `The badge PIN of ${staff} was reset. They are signed out of every scanner.`,
  },
  device_moved: {
    subject: 'Staff badge moved to a new phone',
    body: (staff) =>
      `The badge of ${staff} was added to a new phone. Its old phones stopped updating. Check Activity if this was not expected.`,
  },
  google_second_save: {
    subject: 'Staff badge saved to a second Google Wallet',
    body: (staff) =>
      `${staff}'s badge was saved to a second Google Wallet. Replace its codes to reissue.`,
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
