import { useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { BADGE_SETUP_COPY } from '@/shared/copy/scan-badges.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import { ConfirmDialog, toast } from '@/web/ui/index.ts';
import {
  dismissReview,
  newSetupCode,
  resendInvite,
  resetWithCode,
  type SetupIssue,
  type StaffBadge,
  staffBadgesKey,
  unlinkBadge,
} from './badge-api.ts';
import { dismissReviewConfirm, resetForCodeConfirm, unlinkBadgeConfirm } from './badge-confirms.ts';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { LinkBadgeDialog } from './link-dialog.tsx';
import { SetupCodeDialog } from './setup-code-dialog.tsx';

type Open =
  | { type: 'link' }
  | { type: 'code'; badge: StaffBadge; issue: SetupIssue; linked: boolean; reset?: boolean }
  | { type: 'reset' | 'dismiss' | 'unlink'; badge: StaffBadge };

interface BadgeActionsTarget {
  orgId: string;
  staffId: string;
  name: string;
  org: string;
  timeZone: string;
  /** Refreshes the staff list, whose chips follow the badge state. */
  onChanged: () => void;
}

/** Badge actions and the dialogs they open. The setup code stays in this hook's state only. */
export function useBadgeActions(t: BadgeActionsTarget) {
  const client = useQueryClient();
  const [open, setOpen] = useState<Open>();
  const [busy, setBusy] = useState<string>();
  const close = () => setOpen(undefined);
  const changed = () => {
    void client.invalidateQueries({ queryKey: staffBadgesKey(t.orgId, t.staffId) });
    t.onChanged();
  };
  const run = async (key: string, title: string, act: () => Promise<void>) => {
    setBusy(key);
    try {
      await act();
    } catch (cause) {
      if (!isStepUp(cause)) toast.error(cause, title);
    } finally {
      setBusy(undefined);
    }
  };

  const newCode = (badge: StaffBadge) => {
    // A set PIN must be reset first; the reset issues the code for this link.
    if (badge.onboarding?.pinSetAt) return setOpen({ type: 'reset', badge });
    return run(`code:${badge.id}`, C.codeFailed, async () => {
      try {
        const issue = await newSetupCode(t.orgId, t.staffId, badge.id);
        setOpen({ type: 'code', badge, issue, linked: false });
      } catch (cause) {
        if (isApiError(cause) && cause.code === 'BADGE_PIN_ALREADY_SET') {
          setOpen({ type: 'reset', badge });
          return;
        }
        throw cause;
      } finally {
        changed();
      }
    });
  };

  const invite = (badge: StaffBadge) =>
    run(`invite:${badge.id}`, C.inviteFailed, async () => {
      try {
        await resendInvite(t.orgId, t.staffId, badge.id);
        toast.sent(badge.mode === 'test' ? C.inviteTest : C.inviteSent);
        changed();
      } catch (cause) {
        if (isApiError(cause) && cause.status === 429) return void toast.warning(C.inviteLimit);
        if (isApiError(cause) && cause.code === 'BADGE_READY') {
          toast.success(BADGE_SETUP_COPY.badgeReady);
          return changed();
        }
        throw cause;
      }
    });

  const confirm = (
    o: Extract<Open, { badge: StaffBadge; type: 'reset' | 'dismiss' | 'unlink' }>,
  ) => {
    const { badge } = o;
    if (o.type === 'reset')
      return {
        ...resetForCodeConfirm(t.name),
        onConfirm: async () => {
          try {
            const issue = await resetWithCode(t.orgId, t.staffId, badge.id);
            setOpen({
              type: 'code',
              badge,
              issue: issue ?? { setupCode: null, setupExpiresAt: null },
              linked: false,
              reset: true,
            });
          } catch (cause) {
            // The global step-up dialog takes over; the confirm closes rather than repeat it inline.
            if (!isStepUp(cause)) throw cause;
            setOpen(undefined);
            requestStepUp({
              label: C.resetPin,
              retry: { label: C.resetPin, run: () => setOpen({ type: 'reset', badge }) },
            });
          } finally {
            changed();
          }
        },
      };
    if (o.type === 'dismiss')
      return {
        ...dismissReviewConfirm(t.name),
        onConfirm: async () => {
          await dismissReview(t.orgId, t.staffId, badge.id);
          toast.success(C.reviewDismissed);
          changed();
        },
      };
    return {
      ...unlinkBadgeConfirm(t.name),
      destructive: true,
      onConfirm: async () => {
        await unlinkBadge(t.orgId, t.staffId, badge.id);
        toast.success(C.unlinked);
        changed();
      },
    };
  };

  let dialogs: ReactNode = null;
  if (open?.type === 'link')
    dialogs = (
      <LinkBadgeDialog
        orgId={t.orgId}
        staffId={t.staffId}
        name={t.name}
        onClose={close}
        onLinked={(badge, issue) => {
          setOpen({ type: 'code', badge, issue, linked: true });
          changed();
        }}
      />
    );
  else if (open?.type === 'code')
    dialogs = (
      <SetupCodeDialog
        badge={open.badge}
        issue={open.issue}
        name={t.name}
        org={t.org}
        timeZone={t.timeZone}
        linked={open.linked}
        reset={open.reset ?? false}
        onClose={close}
      />
    );
  else if (open) {
    const { typed: _typed, ...copy } = confirm(open);
    dialogs = (
      <ConfirmDialog
        open
        onOpenChange={(next) => {
          if (!next) setOpen((cur) => (cur === open ? undefined : cur));
        }}
        {...copy}
      />
    );
  }

  return {
    busy,
    dialogs,
    link: () => setOpen({ type: 'link' }),
    newCode,
    invite,
    /** Reset the personal PIN; the reset issues a new code and needs a step-up. */
    resetPin: (badge: StaffBadge) => setOpen({ type: 'reset', badge }),
    dismiss: (badge: StaffBadge) => setOpen({ type: 'dismiss', badge }),
    unlink: (badge: StaffBadge) => setOpen({ type: 'unlink', badge }),
  };
}
