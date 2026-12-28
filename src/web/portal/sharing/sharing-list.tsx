import type { ProfileSharingItem } from '@/shared/contracts/profile-sharing-inbox.ts';
import { Button, ListRow, ListRows } from '../../ui/index.ts';
import { stateLabel } from './receipt-label.ts';
import { passLabel, purpose } from './sharing-terms.tsx';
import type { useProfileSharing } from './use-profile-sharing.ts';

type Props = Pick<ReturnType<typeof useProfileSharing>, 'notice' | 'opening' | 'busy'> & {
  items: ProfileSharingItem[];
  passId: string | undefined;
  review: (id: string) => void;
};

export function SharingList({ items, notice, opening, busy, passId, review }: Props) {
  return (
    <ListRows label="Sharing requests">
      {items.map((item) => (
        <ListRow
          key={item.requestId}
          title={item.policy.recipient}
          meta={
            <>
              {!passId && <span className="block">{passLabel(item)}</span>}
              {purpose(item.policy.purpose)} · {item.required ? 'Required' : 'Optional'}
              <br />
              {item.askAt === 'when_added' ? 'When added' : 'First scan'} ·{' '}
              {stateLabel(item, notice?.requestId === item.requestId ? notice.state : item.state)}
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
                onClick={() => review(item.requestId)}
              >
                {opening === item.requestId ? 'Loading' : 'Review'}
              </Button>
            )
          }
        />
      ))}
    </ListRows>
  );
}
