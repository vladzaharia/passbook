import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSession } from '../../lib/session.ts';
import { takeSharingCode } from '../../lib/sharing-code.ts';
import { Button, Card, CardHeader } from '../../ui/index.ts';
import { Sharing } from './profile-sharing.tsx';

export function AccountSharing({ userId }: { userId: string }) {
  const { authed } = useSession();
  const [open, set] = useState(false);
  const [entry, setEntry] = useState<{ userId: string; code: string } | undefined>();
  const locator = entry?.userId === userId ? entry.code : undefined;
  useEffect(() => {
    const code = takeSharingCode('desk');
    if (code) {
      setEntry({ userId, code });
      set(true);
    } else setEntry((previous) => (previous?.userId === userId ? previous : undefined));
  }, [userId]);
  if (authed?.amr !== 'oidc' || authed.user.id !== userId) return null;
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <Card>
      <CardHeader
        title="Test sharing"
        actions={
          <Button
            size="sm"
            variant="ghost"
            aria-expanded={open}
            aria-label={open ? 'Hide pass sharing' : 'Show pass sharing'}
            iconEnd={<Chevron aria-hidden />}
            onClick={() => {
              if (open) setEntry(undefined);
              set(!open);
            }}
          >
            {open ? 'Hide' : 'Show'}
          </Button>
        }
      />
      {open ? (
        <Sharing
          key={userId}
          userId={userId}
          embedded
          deskLocator={locator}
          onDeskUsed={() => setEntry(undefined)}
        />
      ) : null}
    </Card>
  );
}
