import { type ReactNode, useLayoutEffect, useRef } from 'react';
import type { ProfileDecisionNoticeSchema } from '@/shared/contracts/profile-decision.ts';
import type {
  ProfileSharingItem,
  ProfileSharingReviewSchema,
} from '@/shared/contracts/profile-sharing-inbox.ts';
import { Button } from '../../ui/index.ts';

export function ReviewSection({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const section = ref.current;
    section?.focus({ preventScroll: true });
    section?.scrollIntoView?.({ block: 'start' });
  }, []);
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label="Sharing details"
      className="mt-4 scroll-mt-20 border-t border-border pt-4"
    >
      {children}
    </section>
  );
}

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
export const assuranceRank = { self: 0, endpoint: 1, verified: 2 } as const;
const duration = (seconds: number) => {
  const unit =
    seconds % 86400 === 0
      ? (['day', seconds / 86400] as const)
      : seconds % 3600 === 0
        ? (['hour', seconds / 3600] as const)
        : (['second', seconds] as const);
  return `${unit[1]} ${unit[0]}${unit[1] === 1 ? '' : 's'}`;
};
export const purpose = (value: string) =>
  value === 'visit_receipt' ? 'Visit receipt' : 'Check-in eligibility';

export const passLabel = (item: ProfileSharingItem) =>
  `${item.templateName} · ${item.passId.slice(-6).toUpperCase()}`;

export function SharingTerms({
  notice,
  reviewed,
}: {
  notice: typeof ProfileSharingReviewSchema._output;
  reviewed: ProfileSharingItem | undefined;
}) {
  return (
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
        {'delegation' in notice
          ? notice.policy.outputs.map((output) => labels[output] ?? output).join(', ')
          : notice.fields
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
      <dd>
        {notice.policy.channel === 'staff_view' ? 'Shown to staff' : 'Test email · No email sent'}
      </dd>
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
  );
}

export function SampleStatus({
  decision,
  busy,
  statusUnavailable,
  changeSample,
  check,
}: {
  decision: typeof ProfileDecisionNoticeSchema._output;
  busy: boolean;
  statusUnavailable: boolean;
  changeSample: () => void;
  check: () => void;
}) {
  const { sample } = decision;
  if (!sample) return null;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
      <span role="status">
        Test profile · Version {sample.revision}
        {statusUnavailable
          ? ' · Status unavailable'
          : {
              inactive: '',
              current: ' · Up to date',
              pending: ' · Updating',
              closed: ' · Review needed',
            }[sample.projection]}
      </span>
      {statusUnavailable && (
        <Button size="sm" variant="outline" disabled={busy} onClick={check}>
          Check status
        </Button>
      )}
      {['pending', 'approved', 'upcoming'].includes(decision.state) ? (
        <Button size="sm" variant="outline" onClick={changeSample} disabled={busy}>
          Change Test profile
        </Button>
      ) : null}
    </div>
  );
}
