import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { Button, Dialog, DialogContent, KeyValue } from '@/web/ui/index.ts';
import { canMutatePass } from '../passes/api.ts';
import { tagKeys } from './api.ts';
import { StockForm } from './basic-stock.tsx';
import { TagCode } from './tag-code.tsx';

export function BlankStock({ orgId }: { orgId: string }) {
  const mode = useMode();
  const { membership } = useOrgScope();
  if (
    mode !== 'test' ||
    membership?.orgId !== orgId ||
    !membership.capabilities.includes('passes:operate') ||
    !membership.capabilities.includes('org:manage')
  )
    return null;
  return (
    <Register key={`${orgId}:${membership.userId}`} orgId={orgId} userId={membership.userId} />
  );
}

function Register({ orgId, userId }: { orgId: string; userId: string }) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hint, setHint] = useState<string>();
  const client = useQueryClient();
  const close = () => setOpen(false);
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setHint(undefined);
          setFailed(false);
          setOpen(true);
        }}
      >
        Register blank card
      </Button>
      {open ? (
        <Dialog open onOpenChange={setOpen}>
          {hint ? (
            <DialogContent
              title="Test stock registered"
              footer={<Button onClick={close}>Done</Button>}
            >
              <KeyValue items={[{ label: 'Code', value: <TagCode hint={hint} /> }]} />
            </DialogContent>
          ) : (
            <StockForm
              tag={null}
              orgId={orgId}
              current={() => canMutatePass(client, { orgId, mode: 'test' }, userId)}
              failure={failed ? 'Card unavailable. Check stock before trying again.' : undefined}
              fail={() => setFailed(true)}
              close={close}
              done={(code) => {
                setHint(code);
                void client.invalidateQueries({ queryKey: tagKeys.all });
              }}
            />
          )}
        </Dialog>
      ) : null}
    </>
  );
}
