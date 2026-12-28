import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { takeReceiptEntry } from '../../lib/receipt-entry.ts';
import { useSession } from '../../lib/session.ts';
import { takeSharingCode } from '../../lib/sharing-code.ts';
import { Button, Card, CardHeader } from '../../ui/index.ts';
import { Sharing } from './profile-sharing.tsx';

export function AccountSharing({ userId }: { userId: string }) {
  const { authed } = useSession();
  const [open, set] = useState(false);
  const [entry, setEntry] = useState<{ userId: string; code: string } | undefined>();
  const [receipt, setReceipt] = useState<{ userId: string; code: string }>();
  const locator = entry?.userId === userId ? entry.code : undefined;
  useEffect(() => {
    if (authed?.amr !== 'oidc' || authed.user.id !== userId) return;
    const receiptCode = takeReceiptEntry();
    if (receiptCode) {
      setReceipt({ userId, code: receiptCode });
      set(true);
    } else setReceipt((previous) => (previous?.userId === userId ? previous : undefined));
    const code = takeSharingCode('desk');
    if (code) {
      setEntry({ userId, code });
      set(true);
    } else setEntry((previous) => (previous?.userId === userId ? previous : undefined));
  }, [userId, authed]);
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
              if (open) {
                setEntry(undefined);
                setReceipt(undefined);
              }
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
          receiptLocator={receipt?.userId === userId ? receipt.code : undefined}
          onReceiptUsed={() => setReceipt(undefined)}
          onDeskUsed={() => setEntry(undefined)}
        />
      ) : null}
    </Card>
  );
}
