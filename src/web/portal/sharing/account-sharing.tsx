import { ChevronDown, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { useSession } from '../../lib/session.ts';
import { Button, Card, CardHeader } from '../../ui/index.ts';
import { Sharing } from './profile-sharing.tsx';

export function AccountSharing({ userId }: { userId: string }) {
  const { authed } = useSession();
  const [open, set] = useState(false);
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
            onClick={() => set(!open)}
          >
            {open ? 'Hide' : 'Show'}
          </Button>
        }
      />
      {open ? <Sharing userId={userId} embedded /> : null}
    </Card>
  );
}
