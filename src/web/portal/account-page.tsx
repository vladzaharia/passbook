import { useNavigate } from '@tanstack/react-router';
import { KeyRound, Mail } from 'lucide-react';
import { Fragment, useEffect, useRef } from 'react';
import { NO_EMAIL_LABEL } from '../../shared/email.ts';
import { personLabel } from '../lib/format.ts';
import { useSession } from '../lib/session.ts';
import { signInMethodLabel } from '../lib/status.ts';
import { Badge, Card, CardBody, EntityAvatar, PageHeader, toast } from '../ui/index.ts';
import { AccessSection } from './account-access.tsx';
import { EmailsSection } from './account-emails.tsx';
import { SessionsSection } from './account-sessions.tsx';
import { ApprovalsSection } from './approvals-card.tsx';
import { BadgesSection } from './badge-setup/home-card.tsx';
import { BeneficiaryClaim } from './beneficiary-claim.tsx';
import { MyRequestsCard } from './privacy/my-requests-card.tsx';
import { AdmissionDetails } from './profile/admission-details.tsx';
import { PersonalDetails } from './profile/personal-details.tsx';
import { AccountSharing } from './sharing/account-sharing.tsx';
import { VisitSharing } from './sharing/visit-sharing.tsx';
import './portal.css';

export interface AccountPageProps {
  /** ?add=email (from the empty My passes): focus the add-email row. */
  focusAdd?: boolean;
  /** ?verified=<email>: the add-email link just confirmed it. */
  verified?: string;
}

/** An address wraps before the @ and after a dot, never inside the domain's words. */
function BreakableEmail({ email }: { email: string }) {
  const parts = email.split(/(?=@)|(?<=\.)/);
  return (
    <>
      {parts.map((part, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a static split of one string
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          <span className="whitespace-nowrap">{part}</span>
        </Fragment>
      ))}
    </>
  );
}

/**
 * One Account page for the person, in whichever shell it is opened from (portal /account, console
 * /admin/account). Signing out lives in the account menu; ending every session, on Sessions.
 */
export function AccountPage({ focusAdd = false, verified }: AccountPageProps) {
  const navigate = useNavigate();
  const { authed } = useSession();
  const confirmed = useRef(false);
  useEffect(() => {
    if (!verified || confirmed.current) return;
    confirmed.current = true;
    toast.success('Email added');
    // The address leaves the URL at once: a reload must not repeat the toast.
    void navigate({ to: '.', search: (s) => ({ ...s, verified: undefined }), replace: true });
  }, [verified, navigate]);
  const Method = authed?.amr === 'oidc' ? KeyRound : Mail;
  return (
    <>
      <PageHeader title="Account" />
      <div className="grid min-w-0 items-start gap-6 lg:grid-cols-2">
        {authed?.amr === 'oidc' ? (
          <VisitSharing key={authed.user.id} userId={authed.user.id} />
        ) : null}
        <div className="min-w-0 lg:col-span-2">
          <AccessSection />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          {authed ? (
            <Card>
              <CardBody className="flex flex-wrap items-center gap-3">
                <EntityAvatar
                  kind="user"
                  id={authed.user.id}
                  name={personLabel(authed.user)}
                  size={48}
                />
                <div className="min-w-0 flex-1 basis-52">
                  {authed.user.name ? (
                    <p className="truncate text-sm font-semibold text-fg-strong">
                      {authed.user.name}
                    </p>
                  ) : null}
                  <p className="text-sm text-fg-muted">
                    {authed.user.primaryEmail ? (
                      <BreakableEmail email={authed.user.primaryEmail} />
                    ) : (
                      NO_EMAIL_LABEL
                    )}
                  </p>
                </div>
                <Badge tone="neutral" className="shrink-0">
                  <Method aria-hidden />
                  {signInMethodLabel(authed.amr)}
                </Badge>
              </CardBody>
            </Card>
          ) : null}
          {authed?.profileEditing !== undefined ? (
            <PersonalDetails
              key={`${authed.user.id}:${authed.amr}:${authed.profileEditing}`}
              session={authed}
            />
          ) : null}
          {authed?.amr === 'oidc' ? (
            <Fragment key={authed.user.id}>
              <AccountSharing userId={authed.user.id} />
              <BeneficiaryClaim userId={authed.user.id} />
              <AdmissionDetails userId={authed.user.id} />
            </Fragment>
          ) : null}
          <EmailsSection focusAdd={focusAdd} userId={authed?.user.id} />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <BadgesSection />
          <ApprovalsSection />
          <SessionsSection />
          <MyRequestsCard />
        </div>
      </div>
    </>
  );
}
