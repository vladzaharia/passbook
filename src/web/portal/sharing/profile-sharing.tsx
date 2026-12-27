import { useState } from 'react';
import type { DelegationAction } from '@/shared/contracts/person-delegations.ts';
import type { ProfileDecisionInput } from '@/shared/contracts/profile-decision.ts';
import type { ProfileSharingItem } from '@/shared/contracts/profile-sharing-inbox.ts';
import { isApiError } from '../../lib/errors.ts';
import { type AuthedSession, useSession } from '../../lib/session.ts';
import { runFresh } from '../../lib/step-up.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ListRow,
  ListRows,
  QueryFailed,
  SkeletonRows,
  toast,
} from '../../ui/index.ts';
import { ManageDelegations, UseInvitation } from './delegations.tsx';
import { DeskHandoff } from './desk-handoff.tsx';
import { assuranceRank, passLabel, purpose, SharingTerms } from './sharing-terms.tsx';
import { useProfileSharing } from './use-profile-sharing.ts';

const states: Record<ProfileSharingItem['state'], string> = {
  upcoming: 'At first scan',
  pending: 'Needs a decision',
  approved: 'Allowed',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  used: 'Used',
  expired: 'Expired',
};
export function Sharing({
  userId,
  passId,
  embedded = false,
  deskLocator,
  onDeskUsed,
}: {
  userId: string;
  passId?: string | undefined;
  embedded?: boolean;
  deskLocator?: string | undefined;
  onDeskUsed?: (() => void) | undefined;
}) {
  const { view, notice, busy, current, refresh, review, decide, updateSample, close } =
    useProfileSharing(userId, passId);
  const [opening, setOpening] = useState<string | null>(null);
  if (view.state === 'loading')
    return passId ? null : <SkeletonRows label="Loading sharing" rows={2} />;
  if (view.state === 'failed')
    return <QueryFailed subject="Sharing" error={view.error} onRetry={() => refresh()} compact />;
  const decision = notice && !('delegation' in notice) ? notice : null;
  const delegated = notice && 'delegation' in notice ? notice.decision : undefined;
  const reviewed =
    notice && 'delegation' in notice
      ? notice
      : view.items.find((item) => item.requestId === notice?.requestId);
  if (!view.items.length && passId) return null;
  async function redeemed(requestId: string, scopedPass: string, action: DelegationAction) {
    if (action === 'list') return refresh();
    // A preview is separate from a listing. A direct review stays within the redeemed request.
    try {
      await review(requestId, scopedPass);
    } catch (error) {
      if (!isApiError(error) || error.status !== 404 || action === 'preview') throw error;
      if (current()) toast.success('Invitation accepted');
    }
  }
  const open = async (id: string) => {
    setOpening(id);
    try {
      await review(id);
    } catch (error) {
      if (current()) toast.error(error, 'Could not load sharing');
    } finally {
      if (current()) setOpening(null);
    }
  };
  const act = (operation: ProfileDecisionInput['operation']) => {
    void runFresh(
      async () => {
        if (!current()) return;
        try {
          await decide(operation);
          if (current())
            toast.success(
              operation === 'accept'
                ? 'Sharing allowed'
                : operation === 'decline'
                  ? 'Sharing declined'
                  : 'Sharing withdrawn',
            );
        } catch (error) {
          if (!current()) return;
          toast.error(error, 'Could not update sharing');
          if (isApiError(error) && error.status === 409 && notice) await open(notice.requestId);
        }
      },
      {
        label:
          operation === 'accept'
            ? 'Allow sharing'
            : operation === 'decline'
              ? 'Decline sharing'
              : 'Withdraw sharing',
      },
    );
  };
  const changeSample = () => {
    void runFresh(
      async () => {
        if (!current()) return;
        try {
          await updateSample();
        } catch (error) {
          if (!current()) return;
          toast.error(error, 'Could not change the Test profile');
          if (isApiError(error) && error.status === 409 && notice) await open(notice.requestId);
        }
      },
      { label: 'Change Test profile' },
    );
  };
  const content = (
    <CardBody>
      {!passId ? <UseInvitation userId={userId} current={current} onRedeem={redeemed} /> : null}
      {!view.items.length && !notice ? (
        <p className="text-sm text-fg-muted">No sharing requests</p>
      ) : null}
      <ListRows label="Sharing requests">
        {view.items.map((item) => (
          <ListRow
            key={item.requestId}
            title={item.policy.recipient}
            meta={
              <>
                {passLabel(item)}
                <br />
                {purpose(item.policy.purpose)} ·{' '}
                {states[notice?.requestId === item.requestId ? notice.state : item.state]}
              </>
            }
            trailing={
              item.delegation === 'list' ? (
                <span className="text-sm text-fg-muted">Read only</span>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="min-w-20"
                  disabled={busy}
                  onClick={() => void open(item.requestId)}
                >
                  {opening === item.requestId ? 'Loading' : 'Review'}
                </Button>
              )
            }
          />
        ))}
      </ListRows>
      {view.nextCursor ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void refresh(view.nextCursor ?? undefined)}
        >
          Show more
        </Button>
      ) : null}
      {notice ? (
        <section aria-label="Sharing details" className="mt-4 border-t border-border pt-4">
          <div className="flex items-start justify-between gap-3">
            <h3 className="font-semibold">
              {notice.policy.recipient}
              {decision ? '' : delegated ? ' · Delegated decision' : ' · Read only'}
            </h3>
            <Button size="sm" variant="ghost" onClick={close}>
              Close
            </Button>
          </div>
          <SharingTerms notice={notice} reviewed={reviewed} />
          {delegated ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {delegated.actions.map(({ operation }) => (
                <Button
                  size="sm"
                  key={operation}
                  variant={operation === 'decline' ? 'outline' : 'primary'}
                  disabled={busy}
                  onClick={() => act(operation)}
                >
                  {operation === 'accept' ? 'Allow' : 'Decline'}
                </Button>
              ))}
            </div>
          ) : null}
          {decision ? (
            <>
              {reviewed ? (
                <ManageDelegations
                  key={decision.requestId}
                  userId={userId}
                  current={current}
                  passId={reviewed.passId}
                  requestId={decision.requestId}
                  grants={decision.delegations ?? []}
                  canInvite={
                    !decision.deskRequired && ['pending', 'upcoming'].includes(decision.state)
                  }
                  reload={() => open(decision.requestId)}
                />
              ) : null}
              {decision.sample && !decision.deskRequired ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span role="status">
                    Test profile · Version {decision.sample.revision}
                    {
                      {
                        inactive: '',
                        current: ' · Up to date',
                        pending: ' · Updating',
                        closed: ' · Review needed',
                      }[decision.sample.projection]
                    }
                  </span>
                  {['pending', 'approved', 'upcoming'].includes(decision.state) ? (
                    <Button size="sm" variant="outline" onClick={changeSample} disabled={busy}>
                      Change Test profile
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {decision.deskRequired ? (
                <DeskHandoff
                  key={decision.requestId}
                  requestId={decision.requestId}
                  userId={userId}
                  current={current}
                  noticeDigest={decision.noticeDigest}
                  initialLocator={deskLocator}
                  onUsed={onDeskUsed}
                />
              ) : null}
              <div className="mt-4 flex flex-wrap gap-2">
                {!decision.deskRequired &&
                ['upcoming', 'pending', 'declined', 'withdrawn'].includes(decision.state) ? (
                  <Button
                    size="sm"
                    disabled={
                      busy ||
                      decision.fields.some(
                        (f) =>
                          !f.available ||
                          !f.assurance ||
                          assuranceRank[f.assurance] < assuranceRank[decision.policy.assurance],
                      )
                    }
                    onClick={() => act('accept')}
                  >
                    Allow
                  </Button>
                ) : null}
                {!decision.deskRequired &&
                ['upcoming', 'pending', 'withdrawn'].includes(decision.state) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => act('decline')}
                  >
                    Decline
                  </Button>
                ) : null}
                {decision.state === 'approved' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => act('withdraw')}
                  >
                    Withdraw
                  </Button>
                ) : null}
              </div>
            </>
          ) : null}
        </section>
      ) : null}
    </CardBody>
  );
  return embedded ? (
    content
  ) : (
    <Card>
      <CardHeader title="Test sharing" />
      {content}
    </Card>
  );
}

export function ProfileSharing({
  session,
  passId,
}: {
  session: AuthedSession;
  passId?: string | undefined;
}) {
  const { authed } = useSession();
  if (!authed || authed.user.id !== session.user.id) return null;
  if (authed.amr === 'magic_link')
    return passId ? null : (
      <Card>
        <CardHeader title="Test sharing" />
        <CardBody>
          <Button asChild size="sm" variant="outline">
            <a href="/auth/oidc/start?next=/account">Sign in with Polaris ID</a>
          </Button>
        </CardBody>
      </Card>
    );
  if (authed.amr !== 'oidc') return null;
  return (
    <Sharing key={`${session.user.id}:${passId ?? ''}`} userId={session.user.id} passId={passId} />
  );
}
