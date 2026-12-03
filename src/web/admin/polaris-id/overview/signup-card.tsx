import { Button, Card, CardBody, CardHeader, KeyValue } from '@/web/ui/index.ts';
import { SIGNUP_LABEL as L, PAGE_COPY, signupValue } from '../copy.ts';
import type { Status } from '../states.tsx';

const yes = (v: boolean) => (v ? 'Yes' : 'No');

/** Polaris ID's sign-up policy, and who fixes each row that is off: Set up, or the owner in Polaris ID. */
export function SignupCard({ status }: { status: Status }) {
  const s = status.signup;
  const codes = new Set(status.issues.map((i) => i.code));
  const owner = status.origin;
  const note = (setup: boolean) =>
    setup ? (
      <span className="text-xs text-fg-muted">Set up fixes this</span>
    ) : owner ? (
      <Button asChild size="sm" variant="ghost">
        <a href={owner} target="_blank" rel="noreferrer">
          {PAGE_COPY.actions.openIdp}
        </a>
      </Button>
    ) : null;
  const row = (label: string, value: string, bad: string, setup = true) => ({
    label,
    value: (
      <span className="inline-flex flex-wrap items-center gap-x-2">
        {value}
        {codes.has(bad) ? note(setup) : null}
      </span>
    ),
  });
  return (
    <Card>
      <CardHeader title="Sign-up" />
      <CardBody>
        {s ? (
          <KeyValue
            items={[
              row(L.signups, signupValue(s.allowUserSignups), 'signups_not_token'),
              row(
                L.verification,
                signupValue(s.emailVerification),
                'email_verification_not_required',
              ),
              row(L.requireEmail, yes(s.requireUserEmail), 'require_email_off'),
              row(L.verified, yes(s.emailsVerified), 'emails_verified_on'),
              row(L.groups, String(s.defaultGroups), 'default_groups_set', false),
              { label: L.mail, value: s.mail ? 'Set' : 'Not set' },
            ]}
          />
        ) : (
          <p className="text-sm text-fg-muted">Not read yet.</p>
        )}
      </CardBody>
    </Card>
  );
}
