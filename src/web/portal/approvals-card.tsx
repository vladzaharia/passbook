import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { z } from 'zod';
import type { MyApprovalSchema } from '@/shared/contracts/my-approvals.ts';
import { HOLDER_LIVE_COPY as LIVE } from '@/shared/copy/holder-live.ts';
import { MY_APPROVALS_COPY as COPY } from '@/shared/copy/my-approvals.ts';
import { SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { formatDateTime } from '../lib/format.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  FormDialog,
  FormField,
  Textarea,
  toast,
} from '../ui/index.ts';
import { disownApproval, myApprovalsKey, myApprovalsQuery } from './api.ts';

type Approval = z.infer<typeof MyApprovalSchema>;
const TONE = { granted: 'accent', used: 'neutral', disowned: 'danger' } as const;

function NotMeDialog({ row, onClose }: { row: Approval | null; onClose: () => void }) {
  const client = useQueryClient();
  const [note, setNote] = useState('');
  const send = useMutation({
    mutationFn: (v: { id: string; note: string }) => disownApproval(v.id, v.note.trim()),
    onSuccess: async () => {
      toast.success(COPY.notMeDone);
      await client.invalidateQueries({ queryKey: myApprovalsKey });
    },
  });
  return (
    <FormDialog
      open={row !== null}
      onOpenChange={(o) => !o && onClose()}
      title={`${SCAN_BADGE_COPY.notMe}?`}
      description={COPY.notMeConfirm}
      size="sm"
      dirty={note !== ''}
      submitLabel={SCAN_BADGE_COPY.notMe}
      submitTone="danger"
      onClose={() => setNote('')}
      onSubmit={async () => {
        if (!row) return;
        await send.mutateAsync({ id: row.id, note });
        onClose();
      }}
    >
      <FormField label="Note (optional)">
        {(control) => (
          <Textarea
            {...control}
            maxLength={500}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </FormField>
    </FormDialog>
  );
}

/** What the person's badges approved, newest first, each with Not me. Hidden when there is none. */
export function ApprovalsSection() {
  const items = useQuery(myApprovalsQuery).data?.items ?? [];
  const [target, setTarget] = useState<Approval | null>(null);
  if (items.length === 0) return null;
  return (
    <section aria-label={LIVE.approvals} className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-fg-strong">{LIVE.approvals}</h2>
      <Card>
        <CardBody className="flex flex-col p-0">
          {items.slice(0, 5).map((a) => (
            <div
              key={a.id}
              className="flex min-h-11 flex-wrap items-center gap-2 border-b border-border px-4 py-2 last:border-b-0"
            >
              <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-sm text-fg-strong">{a.summary}</p>
                <p className="truncate text-xs text-fg-muted">
                  {COPY.approvalMeta
                    .replace('{requester}', a.requester)
                    .replace('{device}', a.device)}
                  {' · '}
                  {formatDateTime(a.at)}
                </p>
              </div>
              {a.state === 'disowned' ? (
                <Badge tone={TONE.disowned}>{COPY.approvalState.disowned}</Badge>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setTarget(a)}>
                  {SCAN_BADGE_COPY.notMe}
                </Button>
              )}
            </div>
          ))}
        </CardBody>
      </Card>
      <NotMeDialog row={target} onClose={() => setTarget(null)} />
    </section>
  );
}
