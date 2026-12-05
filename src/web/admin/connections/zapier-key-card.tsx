import { KeyRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ZAPIER_COPY } from '@/shared/copy/zapier.ts';
import { formatDateTime } from '@/web/lib/format.ts';
import { reconnectZapierConfirm, revokeZapierKeyConfirm } from '../../lib/confirms-zapier.ts';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  ConfirmDialog,
  KeyValue,
  SecretReveal,
  Skeleton,
  toast,
} from '../../ui/index.ts';
import { QueryFailed } from '../../ui/query-failed.tsx';
import { useZapierActions, useZapierKey } from './zapier-api.ts';

/** The key the Zapier app signs in with: its prefix, last use and mode. Reconnect shows the new secret once. */
export function ZapierKeyCard({
  connectionId,
  orgId,
  canManage,
  onSecret,
}: {
  connectionId: string;
  orgId: string;
  canManage: boolean;
  /** Tells the guide beside it which key is on screen, so its Key field can copy it. */
  onSecret?: ((secret: string | undefined) => void) | undefined;
}) {
  const key = useZapierKey(connectionId);
  const { reconnect, revoke } = useZapierActions(connectionId);
  const [asking, setAsking] = useState<'reconnect' | 'revoke'>();
  const [secret, setSecret] = useState<string>();
  const current = key.data;
  const hadKey = useRef(false);
  useEffect(() => onSecret?.(secret), [secret, onSecret]);

  return (
    <Card>
      <CardHeader title="Key" />
      <CardBody className="flex flex-col gap-4">
        {secret ? (
          <SecretReveal
            fields={[{ label: 'API key', value: secret, copyLabel: 'Copy API key' }]}
            savedLabel="I saved the key"
            onDone={() => {
              setSecret(undefined);
              reconnect.reset();
              if (hadKey.current) toast.info(ZAPIER_COPY.reconnectDone);
            }}
          />
        ) : key.isPending ? (
          <Skeleton className="h-16 w-full" />
        ) : key.isError ? (
          <QueryFailed compact subject="the key" error={key.error} onRetry={() => key.refetch()} />
        ) : (
          <KeyValue
            items={[
              {
                label: 'Key',
                value: current ? (
                  <code className="font-mono">{current.secretPrefix ?? current.prefix}…</code>
                ) : (
                  ZAPIER_COPY.noKey
                ),
              },
              {
                label: 'Last used',
                value: current ? formatDateTime(current.lastUsedAt, 'Never') : '—',
              },
              { label: 'Mode', value: current ? (current.mode === 'test' ? 'Test' : 'Live') : '—' },
            ]}
          />
        )}
        {canManage && !secret ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant={current ? 'outline' : 'primary'}
              iconStart={<KeyRound aria-hidden />}
              disabled={key.isPending || key.isError}
              onClick={() => setAsking('reconnect')}
            >
              {current ? 'Reconnect' : 'Make key'}
            </Button>
            {current ? (
              <Button variant="outline" onClick={() => setAsking('revoke')}>
                Revoke
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardBody>
      <ConfirmDialog
        open={asking === 'reconnect'}
        onOpenChange={(o) => !o && setAsking(undefined)}
        {...reconnectZapierConfirm(Boolean(current))}
        onConfirm={async () => {
          hadKey.current = Boolean(current);
          const minted = await reconnect.mutateAsync();
          if (minted.secret) setSecret(minted.secret);
          else toast.info(ZAPIER_COPY.alreadyMade);
        }}
      />
      <ConfirmDialog
        open={asking === 'revoke'}
        onOpenChange={(o) => !o && setAsking(undefined)}
        destructive
        {...revokeZapierKeyConfirm()}
        onConfirm={async () => {
          if (!current) return;
          await revoke.mutateAsync({ id: current.id, orgId });
          toast.success('Key revoked');
        }}
      />
    </Card>
  );
}
