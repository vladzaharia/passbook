import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { useSession } from '@/web/lib/session.ts';
import { Button, PageHeader, SkeletonDetail } from '@/web/ui/index.ts';
import { useDockState } from '@/web/ui/lesson/dock-store.ts';
import { useIdpConnected } from '../idp/status-queries.ts';
import { NewUserWizard } from '../users/invite/new-user-wizard.tsx';
import { PRACTICE_INVITE_LESSON } from '../users/invite/practice-invite.ts';
import { MembersDevelopersSlot } from './members-developers-slot.tsx';
import { MembersPanel } from './org-access.tsx';

/** Mounted behind the org gate, which admits only a members:manage membership. */
export function MembersPage() {
  const { membership } = useOrgScope();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const { isAdmin } = useSession();
  const connected = useIdpConnected();
  const personal = membership?.personal === true;
  // The practice lesson teaches the plain invite, so it never opens the account wizard.
  const practice = useDockState().active === PRACTICE_INVITE_LESSON;
  const provision = isAdmin && connected && membership && !personal && !practice;
  return (
    <>
      <PageHeader
        title="Members"
        actions={
          membership && !personal ? (
            <Button
              data-tour="mb-invite"
              iconStart={<Plus aria-hidden />}
              onClick={() => (provision ? setProvisioning(true) : setInviteOpen(true))}
            >
              Invite member
            </Button>
          ) : null
        }
      />
      {provision ? (
        <NewUserWizard
          open={provisioning}
          onOpenChange={setProvisioning}
          org={{ id: membership.orgId, name: membership.orgName }}
          title="Invite member"
        />
      ) : null}
      {membership ? (
        <div className="flex flex-col gap-6">
          <MembersPanel
            key={membership.orgId}
            org={{ id: membership.orgId, name: membership.orgName, personal: membership.personal }}
            canManage={membership.capabilities.includes('org:manage')}
            inviteOpen={inviteOpen}
            onInviteOpenChange={(next) =>
              provision && next ? setProvisioning(true) : setInviteOpen(next)
            }
          />
          {personal ? null : <MembersDevelopersSlot orgId={membership.orgId} />}
        </div>
      ) : (
        <SkeletonDetail label="Loading members" />
      )}
    </>
  );
}
