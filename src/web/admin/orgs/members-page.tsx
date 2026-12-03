import { Plus, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { useSession } from '@/web/lib/session.ts';
import { Button, PageHeader, SkeletonDetail } from '@/web/ui/index.ts';
import { useIdpConnected } from '../idp/status-queries.ts';
import { NewUserWizard } from '../users/invite/new-user-wizard.tsx';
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
  const provision = isAdmin && connected && membership && !personal;
  return (
    <>
      <PageHeader
        title="Members"
        actions={
          membership && !personal ? (
            <>
              {provision ? (
                <Button
                  variant="secondary"
                  iconStart={<UserPlus aria-hidden />}
                  onClick={() => setProvisioning(true)}
                >
                  New user
                </Button>
              ) : null}
              <Button iconStart={<Plus aria-hidden />} onClick={() => setInviteOpen(true)}>
                Invite member
              </Button>
            </>
          ) : null
        }
      />
      {provision ? (
        <NewUserWizard
          open={provisioning}
          onOpenChange={setProvisioning}
          org={{ id: membership.orgId, name: membership.orgName }}
        />
      ) : null}
      {membership ? (
        <div className="flex flex-col gap-6">
          <MembersPanel
            key={membership.orgId}
            org={{ id: membership.orgId, name: membership.orgName, personal: membership.personal }}
            inviteOpen={inviteOpen}
            onInviteOpenChange={setInviteOpen}
          />
          {personal ? null : <MembersDevelopersSlot orgId={membership.orgId} />}
        </div>
      ) : (
        <SkeletonDetail label="Loading members" />
      )}
    </>
  );
}
