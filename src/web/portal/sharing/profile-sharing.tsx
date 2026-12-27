import { useState } from 'react';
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
import { DeskHandoff } from './desk-handoff.tsx';
import { useProfileSharing } from './use-profile-sharing.ts';

const labels: Record<string, string> = {
  full_name: 'Name',
  age_threshold: 'Age check',
  age_range: 'Age range',
  age: 'Age',
  birth_date: 'Date of birth',
  email: 'Email',
  city: 'City',
  address: 'Address',
  portrait: 'Portrait',
};
const assuranceRank = { self: 0, endpoint: 1, verified: 2 } as const;
const duration = (seconds: number) => {
  const unit =
    seconds % 86400 === 0
      ? (['day', seconds / 86400] as const)
      : seconds % 3600 === 0
        ? (['hour', seconds / 3600] as const)
        : (['second', seconds] as const);
  return `${unit[1]} ${unit[0]}${unit[1] === 1 ? '' : 's'}`;
};
const states: Record<ProfileSharingItem['state'], string> = {
  upcoming: 'At first scan',
  pending: 'Needs a decision',
  approved: 'Allowed',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  used: 'Used',
  expired: 'Expired',
};
const purpose = (value: string) =>
  value === 'visit_receipt' ? 'Visit receipt' : 'Check-in eligibility';

const passLabel = (item: ProfileSharingItem) =>
  `${item.templateName} · ${item.passId.slice(-6).toUpperCase()}`;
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
  const { view, notice, busy, current, refresh, review, decide, close } = useProfileSharing(
    userId,
    passId,
  );
  const [opening, setOpening] = useState<string | null>(null);
  if (view.state === 'loading')
    return passId ? null : <SkeletonRows label="Loading sharing" rows={2} />;
  if (view.state === 'failed')
    return <QueryFailed subject="Sharing" error={view.error} onRetry={() => refresh()} compact />;
  const reviewed = notice
    ? view.items.find((item) => item.requestId === notice.requestId)
    : undefined;
  if (!view.items.length && embedded)
    return (
      <CardBody>
        <p className="text-sm text-fg-muted">No sharing requests</p>
      </CardBody>
    );
  if (!view.items.length)
    return passId ? null : (
      <Card>
        <CardHeader title="Test sharing" />
        <CardBody>
          <p className="text-sm text-fg-muted">No sharing requests</p>
        </CardBody>
      </Card>
    );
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
  const content = (
    <CardBody>
      <ListRows label="Sharing requests">
        {view.items.map((item) => (
          <ListRow
            key={item.requestId}
            title={item.policy.recipient}
            meta={
              <>
                {passLabel(item)}
                <br />
                {purpose(item.policy.purpose)} · {states[item.state]}
              </>
            }
            trailing={
              <Button
                size="sm"
                variant="outline"
                className="min-w-20"
                disabled={busy}
                onClick={() => void open(item.requestId)}
              >
                {opening === item.requestId ? 'Loading' : 'Review'}
              </Button>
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
            <h3 className="font-semibold">{notice.policy.recipient}</h3>
            <Button size="sm" variant="ghost" onClick={close}>
              Close
            </Button>
          </div>
          <dl className="mt-3 grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
            {reviewed ? (
              <>
                <dt className="text-fg-muted">Pass</dt>
                <dd>{passLabel(reviewed)}</dd>
              </>
            ) : null}
            <dt className="text-fg-muted">Service</dt>
            <dd>{purpose(notice.policy.purpose)}</dd>
            <dt className="text-fg-muted">Shared with</dt>
            <dd>{notice.policy.audience}</dd>
            <dt className="text-fg-muted">Details</dt>
            <dd>
              {notice.fields
                .map(
                  (f) =>
                    `${f.output === 'age_threshold' ? `Age ${notice.policy.ageThreshold} or older` : (labels[f.output] ?? f.output)}${f.available && f.assurance && assuranceRank[f.assurance] >= assuranceRank[notice.policy.assurance] ? '' : ' (unavailable)'}`,
                )
                .join(', ')}
            </dd>
            <dt className="text-fg-muted">When</dt>
            <dd>{notice.askAt === 'when_added' ? 'When added' : 'At first scan'}</dd>
            <dt className="text-fg-muted">Requirement</dt>
            <dd>{notice.required ? 'Required for check-in' : 'Optional'}</dd>
            <dt className="text-fg-muted">Use</dt>
            <dd>{notice.policy.use === 'once' ? 'Once' : 'Ongoing'}</dd>
            {notice.policy.datePolicy ? (
              <>
                <dt className="text-fg-muted">Age rules</dt>
                <dd>
                  {notice.policy.datePolicy.jurisdiction} · {notice.policy.datePolicy.timeZone}
                </dd>
              </>
            ) : null}
            {notice.policy.necessity ? (
              <>
                <dt className="text-fg-muted">Reason</dt>
                <dd>{notice.policy.necessity}</dd>
              </>
            ) : null}
            <dt className="text-fg-muted">Method</dt>
            <dd>{notice.policy.channel === 'staff_view' ? 'Shown to staff' : 'Sent by email'}</dd>
            <dt className="text-fg-muted">Verification</dt>
            <dd>
              {notice.policy.assurance === 'self'
                ? 'Self provided'
                : notice.policy.assurance === 'endpoint'
                  ? 'Contact verified'
                  : 'Verified'}
            </dd>
            <dt className="text-fg-muted">Access</dt>
            <dd>{duration(notice.policy.durationSeconds)}</dd>
            <dt className="text-fg-muted">Changes</dt>
            <dd>{notice.policy.updates === 'reauthorize' ? 'Ask again' : 'Follow updates'}</dd>
            <dt className="text-fg-muted">Retention</dt>
            <dd>{notice.policy.retention}</dd>
            {notice.policy.history !== 'none' ? (
              <>
                <dt>Earlier visits</dt>
                <dd>
                  {
                    {
                      permitted_names: 'Previous name',
                      permitted_portraits: 'Earlier photos',
                      permitted_names_and_portraits: 'Previous name and earlier photos',
                    }[notice.policy.history]
                  }
                </dd>
              </>
            ) : null}
            {notice.policy.alternative ? (
              <>
                <dt className="text-fg-muted">Alternative</dt>
                <dd>{notice.policy.alternative}</dd>
              </>
            ) : null}
          </dl>
          {notice.deskRequired ? (
            <DeskHandoff
              key={notice.requestId}
              requestId={notice.requestId}
              userId={userId}
              current={current}
              noticeDigest={notice.noticeDigest}
              initialLocator={deskLocator}
              onUsed={onDeskUsed}
            />
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {!notice.deskRequired &&
            ['upcoming', 'pending', 'declined', 'withdrawn'].includes(notice.state) ? (
              <Button
                size="sm"
                disabled={
                  busy ||
                  notice.fields.some(
                    (f) =>
                      !f.available ||
                      !f.assurance ||
                      assuranceRank[f.assurance] < assuranceRank[notice.policy.assurance],
                  )
                }
                onClick={() => act('accept')}
              >
                Allow
              </Button>
            ) : null}
            {!notice.deskRequired && ['upcoming', 'pending', 'withdrawn'].includes(notice.state) ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act('decline')}>
                Decline
              </Button>
            ) : null}
            {notice.state === 'approved' ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act('withdraw')}>
                Withdraw
              </Button>
            ) : null}
          </div>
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
