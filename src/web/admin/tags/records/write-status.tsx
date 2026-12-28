import { useEffect, useRef, useState } from 'react';
import { TagJobSchema, tagJobPath } from '@/shared/contracts/nfc-tag-jobs.ts';
import { api } from '@/web/lib/api.ts';
import { Button, KeyValue } from '@/web/ui/index.ts';

type Status =
  | 'checking'
  | 'unavailable'
  | 'mismatch'
  | 'pending'
  | 'active'
  | 'activated'
  | 'done'
  | 'cancelled'
  | 'expired'
  | 'failed';
const labels: Record<Status, string> = {
  checking: 'Checking',
  unavailable: 'Unavailable',
  mismatch: 'Job does not match',
  pending: 'Waiting for scanner',
  active: 'In progress',
  done: 'Completed · 1 of 1',
  activated: 'Record active · 1 of 1',
  cancelled: 'Cancelled',
  expired: 'Expired',
  failed: 'Failed',
};

export function WriteStatus({
  orgId,
  jobId,
  recordId,
}: {
  orgId: string;
  jobId: string;
  recordId: string;
}) {
  const [status, setStatus] = useState<Status>('checking');
  const refresh = useRef<() => void>(null);
  useEffect(() => {
    let request: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function check() {
      if (timer) clearTimeout(timer);
      request?.abort();
      const controller = new AbortController();
      request = controller;
      try {
        const job = await api.get(`/api/v1${tagJobPath(jobId)}`, TagJobSchema, {
          query: { orgId },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const matches =
          job.id === jobId &&
          job.mode === 'test' &&
          job.kind === 'write' &&
          job.binding === 'pass' &&
          job.lock === 'none' &&
          job.targetCount === 1 &&
          !!job.passId;
        const next =
          !matches || (job.state === 'done' && job.doneCount !== 1) || job.doneCount > 1
            ? 'mismatch'
            : job.state === 'done' && job.compact === true && job.recordId === recordId
              ? 'activated'
              : job.state;
        setStatus(next);
        if (next === 'pending' || next === 'active' || next === 'activated' || next === 'done')
          timer = setTimeout(check, 5000);
      } catch {
        if (!controller.signal.aborted) setStatus('unavailable');
      }
    }
    refresh.current = () => {
      setStatus('checking');
      void check();
    };
    refresh.current();
    return () => {
      refresh.current = null;
      request?.abort();
      if (timer) clearTimeout(timer);
    };
  }, [orgId, jobId, recordId]);
  return (
    <div className="grid gap-3">
      <KeyValue items={[{ label: 'Write job', value: labels[status] }]} />
      {status === 'done' ? (
        <p className="text-sm text-fg-muted">Record activation not confirmed.</p>
      ) : null}
      <Button
        variant="outline"
        disabled={status === 'checking'}
        onClick={() => refresh.current?.()}
      >
        Check again
      </Button>
    </div>
  );
}
