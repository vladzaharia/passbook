import { Button, QueryFailed } from '@/web/ui/index.ts';
import { StateView } from '@/web/ui/state-view.tsx';
import type { ScanStaff } from '../staff-dialogs.tsx';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';
import { BadgePanel } from './badge-panel.tsx';
import { useBadgePerson } from './use-badge-person.ts';

/** The badge panel a `?staffId` link opens, found past the loaded rows when needed. */
export function BadgeDeepLink({
  orgId,
  mode,
  staffId,
  loaded,
  ready,
  canManage,
  canLink,
  onClose,
  onChanged,
}: {
  orgId: string;
  mode: string;
  staffId: string;
  loaded: ScanStaff[];
  ready: boolean;
  canManage: boolean;
  canLink: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const badge = useBadgePerson({ orgId, mode, staffId, loaded, ready });
  if (badge.error)
    return <QueryFailed compact subject={C.person} error={badge.error} onRetry={badge.retry} />;
  if (badge.missing)
    return (
      <StateView
        size="inline"
        state="not-found"
        art="people"
        title={C.personMissing}
        secondary={
          <Button variant="ghost" onClick={onClose}>
            {C.close}
          </Button>
        }
      />
    );
  if (!badge.person) return null;
  return (
    <BadgePanel
      orgId={orgId}
      staff={badge.person}
      canManage={canManage}
      canLink={canLink}
      onClose={onClose}
      onChanged={onChanged}
    />
  );
}
