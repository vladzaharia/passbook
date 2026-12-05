import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { z } from 'zod';
import type { ConnectionDetailSchema } from '@/shared/contracts/connections.ts';
import { voidConfirm } from '../../lib/confirms.ts';
import { Button, Callout, ConfirmDialog, toast } from '../../ui/index.ts';
import { useConnectionActions } from './api.ts';
import { heldText, voidedByLink } from './labels.ts';

type Held = NonNullable<z.infer<typeof ConnectionDetailSchema>['voidHold']>;

/** A sync held for voiding too many passes: void them, or discard and let the next sync decide. */
export function VoidHoldAlert({
  connection,
  canManage,
}: {
  connection: { id: string; voidHold: Held | null };
  canManage: boolean;
}) {
  const hold = connection.voidHold;
  const { voidHold } = useConnectionActions(connection.id);
  const [confirming, setConfirming] = useState(false);
  if (!hold) return null;
  const discard = async () => {
    try {
      await voidHold.mutateAsync('discard');
      toast.success('Hold discarded');
    } catch (error) {
      toast.error(error, 'Could not discard');
    }
  };
  return (
    <>
      <Callout
        tone="warning"
        actionsAside
        actions={
          <>
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/passes" search={voidedByLink(connection.id)}>
                Voided passes
              </Link>
            </Button>
            {canManage ? (
              <>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={voidHold.isPending}
                  onClick={() => setConfirming(true)}
                >
                  Void them
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  loading={voidHold.isPending && voidHold.variables === 'discard'}
                  disabled={voidHold.isPending}
                  onClick={() => void discard()}
                >
                  Discard
                </Button>
              </>
            ) : null}
          </>
        }
      >
        {heldText(hold)}
      </Callout>
      {canManage ? (
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          {...voidConfirm(hold.planned)}
          destructive
          onConfirm={async () => {
            await voidHold.mutateAsync('confirm');
            toast.success('Voiding passes');
          }}
        />
      ) : null}
    </>
  );
}
