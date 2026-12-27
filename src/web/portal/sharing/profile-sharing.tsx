import { type AuthedSession, useSession } from '../../lib/session.ts';
import { Button, Card, CardBody, CardHeader } from '../../ui/index.ts';
import { Sharing } from './sharing-requests.tsx';

export { Sharing };

export function ProfileSharing({
  session,
  passId,
  atAddition,
}: {
  session: AuthedSession;
  passId?: string | undefined;
  atAddition?: boolean | undefined;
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
    <Sharing
      key={`${session.user.id}:${passId ?? ''}`}
      userId={session.user.id}
      passId={passId}
      atAddition={!!atAddition}
    />
  );
}
