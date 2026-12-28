import type { StaffOutput } from '../../../../shared/contracts/scan-profile-view.ts';
import { formatCalendarDate } from '../../../lib/format.ts';
import { Button } from '../../../ui/button.tsx';
import { PersonAvatar } from '../lists/person-avatar.tsx';
import { type ProfileReviewProps, useProfileReview } from './use-profile-review.ts';
import './profile-review.css';

function fact(o: Exclude<StaffOutput, { output: 'portrait' }>): [string, string] {
  switch (o.output) {
    case 'full_name':
      return ['Full name', o.value];
    case 'birth_date':
      return ['Date of birth', formatCalendarDate(o.value)];
    case 'age':
      return ['Age', String(o.value)];
    case 'age_threshold':
      return ['Age check', `${o.threshold}+`];
    case 'age_range':
      return [
        'Age range',
        {
          under_18: 'Under 18',
          '18_24': '18–24',
          '25_34': '25–34',
          '35_44': '35–44',
          '45_54': '45–54',
          '55_64': '55–64',
          '65_plus': '65+',
        }[o.value],
      ];
    case 'city':
      return ['City', o.value];
    case 'address': {
      const a = o.value;
      return [
        'Address',
        [a.line1, a.line2, a.city, a.region, a.postalCode, a.country].filter(Boolean).join(', '),
      ];
    }
  }
}

// The Test service returns synthetic versions. Never treat a version as a fetch URL.
const samples = ['curious-dark', 'm-happy-dark', 'happy-dark', 'curious-light'] as const;
function sampleArt(version: string) {
  const n = Number(/^sample-(\d+)$/.exec(version)?.[1]);
  return Number.isSafeInteger(n) && n >= 1 ? samples[(n - 1) % samples.length] : undefined;
}

function SamplePhoto({
  art,
  current = false,
}: {
  art: (typeof samples)[number];
  current?: boolean;
}) {
  const label = current ? 'Current photo' : 'Previous photo';
  return (
    <span role="img" aria-label={label} data-current={current}>
      <PersonAvatar
        name={label}
        photoUrl={`/email/buddy-${art}-top-2x.png`}
        size={current ? 'lg' : 'sm'}
      />
    </span>
  );
}

export function ProfileReviewFields({
  outputs,
  earlierPortraits,
  previousName,
  onHistory,
}: {
  outputs: readonly StaffOutput[];
  earlierPortraits?: string[] | undefined;
  previousName?: string | null;
  onHistory?: (() => void) | undefined;
}) {
  const portrait = outputs.find((o) => o.output === 'portrait');
  const current = portrait && sampleArt(portrait.version);
  const earlier = new Set(earlierPortraits?.map(sampleArt));
  earlier.delete(current);
  return (
    <>
      {current ? (
        <div className="op-profile-photos">
          <SamplePhoto art={current} current />
          {Array.from(earlier, (art) => art && <SamplePhoto key={art} art={art} />)}
        </div>
      ) : null}
      <dl className="op-profile-outputs">
        {outputs.map((o) => {
          if (o.output === 'portrait') return null;
          const [label, value] = fact(o);
          return (
            <div key={o.output}>
              <dt>{label}</dt>
              <dd dir="auto">{value}</dd>
              {o.output === 'full_name' && onHistory ? (
                previousName ? (
                  <>
                    <dt>{previousName === value ? 'Name history' : 'Previous name'}</dt>
                    <dd dir="auto">
                      {previousName === value ? 'Changed, then restored' : previousName}
                    </dd>
                  </>
                ) : (
                  <dd>
                    <Button variant="link" size="sm" onClick={onHistory}>
                      Name changed
                    </Button>
                  </dd>
                )
              ) : null}
            </div>
          );
        })}
      </dl>
    </>
  );
}

function Review(props: ProfileReviewProps) {
  const { display, previousName, pending, control } = useProfileReview(props);
  return (
    <section
      className="op-profile-review"
      aria-label={props.optional ? 'Shared details' : 'Check details'}
    >
      {display ? (
        <ProfileReviewFields
          outputs={display.outputs}
          earlierPortraits={display.earlierPortraits}
          previousName={previousName}
          onHistory={
            !props.optional && display.nameChanged ? () => control.current?.name() : undefined
          }
        />
      ) : (
        <p role="status">{pending ? 'Saving…' : 'Checking…'}</p>
      )}
      {!props.optional ? (
        <div className="op-profile-answer">
          <Button
            variant="outline"
            disabled={!display}
            onClick={() => control.current?.end('mismatch')}
          >
            Mismatch
          </Button>
          <Button disabled={!display} onClick={() => control.current?.end('matched')}>
            Match
          </Button>
        </div>
      ) : null}
      <Button variant="ghost" disabled={pending} onClick={() => control.current?.end('cancel')}>
        {props.optional ? 'Close' : 'Cancel'}
      </Button>
    </section>
  );
}

export function ProfileReview(props: ProfileReviewProps) {
  return <Review key={props.attemptId} {...props} />;
}
