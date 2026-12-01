import { useState } from 'react';
import { errorMessage } from '../../../lib/errors.ts';
import { formatDateTimeIn } from '../../../lib/format.ts';
import { Badge } from '../../../ui/badge.tsx';
import { Button } from '../../../ui/button.tsx';
import { SegmentedControl } from '../../../ui/segmented-control.tsx';
import { type ConnectionToolsApi, type OAuthOutcome, useMutation } from './api.ts';

const OUTCOMES = [
  { value: 'grant', label: 'Grant' },
  { value: 'refuse', label: 'Refuse' },
  { value: 'expire', label: 'Expire' },
  { value: 'slow', label: 'Slow' },
  { value: 'error', label: 'Error' },
] as const;

/** Runs the OAuth flow against the mock provider with the chosen outcome. */
export function OAuthMock({
  api,
  connection,
  timeZone,
}: {
  api: ConnectionToolsApi;
  connection: string;
  timeZone: string;
}) {
  const [outcome, setOutcome] = useState<OAuthOutcome>('grant');
  const run = useMutation({ mutationFn: () => api.oauth(connection, outcome) });
  const r = run.data;
  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        label="Outcome"
        options={OUTCOMES}
        value={outcome}
        onValueChange={setOutcome}
      />
      <div>
        <Button disabled={run.isPending} onClick={() => run.mutate()}>
          Run flow
        </Button>
      </div>
      {run.isError ? <p role="alert">{errorMessage(run.error)}</p> : null}
      {r ? (
        <div role="status" className="flex flex-wrap items-center gap-3">
          <Badge tone={r.state === 'connected' ? 'success' : 'danger'}>{r.state}</Badge>
          {r.code ? <span className="font-mono">{r.code}</span> : null}
          {r.scopes.length > 0 ? (
            <span className="font-mono text-fg-muted">{r.scopes.join(' ')}</span>
          ) : null}
          {r.expiresAt ? (
            <span className="text-fg-muted">{formatDateTimeIn(r.expiresAt, timeZone)}</span>
          ) : null}
          <span className="text-fg-muted">{r.durationMs} ms</span>
        </div>
      ) : (
        <p className="text-fg-muted">No run yet</p>
      )}
    </div>
  );
}
