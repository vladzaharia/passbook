import { CircleAlert, KeyRound, Mail, ScanLine, UserCheck, Wallet } from 'lucide-react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import type { TimelineItem } from '@/web/ui/index.ts';
import type { StaffBadge } from './badge-api.ts';
import { BADGE_ADMIN_COPY as C, orgDay, orgTime } from './badge-copy.ts';

type Tone = TimelineItem['tone'];

/** The onboarding steps, each with its time in the org zone, or "Not yet". */
export function badgeSteps(badge: StaffBadge, timeZone: string, short = false): TimelineItem[] {
  const o = badge.onboarding;
  if (!o) return [];
  const at = (ms: number | null) =>
    ms === null ? C.notYet : short ? orgDay(ms, timeZone) : orgTime(ms, timeZone);
  const step = (
    id: string,
    title: string,
    ms: number | null,
    icon: TimelineItem['icon'],
    tone: Tone,
    description?: string,
  ): TimelineItem => ({
    id,
    title,
    time: at(ms),
    icon,
    tone: ms === null ? 'neutral' : tone,
    ...(description ? { description } : {}),
  });
  const wallet = o.wallet.devices > 0;
  const items = [
    step(
      'invited',
      C.invited,
      o.invitedAt,
      Mail,
      'info',
      o.inviteCount > 1 ? C.invites(o.inviteCount) : undefined,
    ),
    step('claimed', BADGE_SETUP_COPY.claimed, o.claimedAt, UserCheck, 'neutral'),
    step('pin', C.pinSet, o.pinSetAt, KeyRound, 'accent'),
    {
      id: 'wallet',
      title: C.inWallet,
      time: wallet ? C.devices(o.wallet.devices) : C.notYet,
      icon: Wallet,
      tone: (wallet ? 'success' : 'neutral') as Tone,
      ...(o.wallet.takeovers > 0 ? { description: C.takeovers(o.wallet.takeovers) } : {}),
    },
    step('first', BADGE_SETUP_COPY.firstSignIn, o.firstSignInAt, ScanLine, 'success'),
  ];
  if (o.review)
    items.push({
      id: 'review',
      title: C.notMe,
      time: '',
      icon: CircleAlert,
      tone: 'danger',
    });
  return items;
}
