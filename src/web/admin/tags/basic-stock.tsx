import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  BlankStockUidSchema,
  CommissionedSchema,
  CommissionSchema,
} from '@/shared/contracts/carriers.ts';
import type { TagDetail } from '@/shared/contracts/nfc-tags.ts';
import { api } from '@/web/lib/api.ts';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { isStepUp, requestStepUp, runFresh } from '@/web/lib/step-up.ts';
import {
  Button,
  CheckboxField,
  Dialog,
  DialogContent,
  FormField,
  Input,
  KeyValue,
} from '@/web/ui/index.ts';
import { canMutatePass } from '../passes/api.ts';
import { tagKeys } from './api.ts';
import { TypePanel } from './assign-manual.tsx';
import { TagCode } from './tag-code.tsx';
import { tagName } from './words.ts';

export function BasicStock({ tag, fresh }: { tag: TagDetail; fresh: boolean }) {
  const mode = useMode();
  const { membership } = useOrgScope();
  if (
    mode !== 'test' ||
    tag.mode !== 'test' ||
    tag.kind !== 'uid' ||
    tag.system !== 'uid' ||
    tag.assurance !== 'basic' ||
    tag.status !== 'active' ||
    tag.state !== 'spare' ||
    tag.binding ||
    tag.keysetId ||
    !membership?.capabilities.includes('passes:operate')
  )
    return null;
  return (
    <Registration
      key={`${membership.userId}:${membership.orgId}:${tag.id}`}
      tag={tag}
      fresh={fresh}
      orgId={membership.orgId}
      userId={membership.userId}
    />
  );
}

function Registration({
  tag,
  fresh,
  orgId,
  userId,
}: {
  tag: TagDetail;
  fresh: boolean;
  orgId: string;
  userId: string;
}) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [failed, setFailed] = useState(false);
  const eligible = fresh && tag.canRegisterStock === true;
  const unavailable = 'Card unavailable. Check stock before trying again.';
  const current = () => {
    const detail = client.getQueryState<TagDetail>(tagKeys.detail(tag.id));
    return (
      detail?.status === 'success' &&
      detail.fetchStatus === 'idle' &&
      detail.data?.canRegisterStock === true &&
      canMutatePass(client, { orgId, mode: 'test' }, userId)
    );
  };
  if (!registered && !eligible)
    return failed && fresh ? (
      <p role="alert" className="text-sm text-danger">
        {unavailable}
      </p>
    ) : null;
  return registered ? (
    <p role="status" className="text-sm text-fg-strong">
      Test stock registered
    </p>
  ) : (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setFailed(false);
          setOpen(true);
        }}
      >
        Register Test stock
      </Button>
      {open ? (
        <Dialog open onOpenChange={setOpen}>
          <StockForm
            tag={tag}
            orgId={orgId}
            current={current}
            failure={failed ? unavailable : undefined}
            fail={() => {
              setFailed(true);
              void client.invalidateQueries({ queryKey: tagKeys.detail(tag.id) });
            }}
            close={() => setOpen(false)}
            done={() => {
              setRegistered(true);
              void client.invalidateQueries({ queryKey: tagKeys.all });
            }}
          />
        </Dialog>
      ) : null}
    </>
  );
}

export function StockForm({
  tag,
  orgId,
  current,
  failure,
  fail,
  close,
  done,
}: {
  tag: TagDetail | null;
  orgId: string;
  current: () => boolean;
  failure: string | undefined;
  fail: () => void;
  close: () => void;
  done: (hint?: string) => void;
}) {
  const [rawId, setRawId] = useState('');
  const [lot, setLot] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const uid = rawId.replace(/[\s:-]/g, '').toUpperCase();
  const body = CommissionSchema.safeParse({
    ...(tag ? { tagId: tag.id } : { blank: { uid } }),
    lotId: lot.trim(),
    condition: 'verified_stock',
  });

  async function submit() {
    if (!body.success || !verified || busy) return;
    pending.current?.abort();
    const task = new AbortController();
    pending.current = task;
    await runFresh(
      async () => {
        if (task.signal.aborted) return;
        if (!current()) return close();
        setBusy(true);
        try {
          const result = await api.post(
            `/api/v1/nfc/orgs/${encodeURIComponent(orgId)}/carriers`,
            CommissionedSchema,
            body.data,
            { signal: task.signal },
          );
          if (task.signal.aborted) return;
          if (!current()) return close();
          if (result.state === 'commissioned' && result.generation === 0 && (tag || result.hint))
            done(result.hint);
          else fail();
        } catch (cause) {
          if (task.signal.aborted) return;
          if (isStepUp(cause)) requestStepUp({ label: 'Register Test stock' });
          else fail();
        } finally {
          if (!task.signal.aborted) {
            setBusy(false);
            pending.current = null;
          }
        }
      },
      { label: 'Register Test stock' },
    );
  }

  return (
    <DialogContent
      title={tag ? 'Register Test stock' : 'Register blank card'}
      footer={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            loading={busy}
            disabled={!body.success || !verified}
            onClick={() => void submit()}
          >
            Register card
          </Button>
        </>
      }
    >
      <div className="grid min-w-0 gap-4">
        {tag ? (
          <KeyValue
            items={[
              { label: 'Basic', value: tagName(tag) },
              { label: 'Code', value: <TagCode hint={tag.hint} /> },
            ]}
          />
        ) : (
          <TypePanel
            disabled={busy}
            value={rawId}
            onChange={(value) => {
              pending.current?.abort();
              setRawId(value);
              setVerified(false);
            }}
            error={
              rawId && !BlankStockUidSchema.safeParse(uid).success
                ? 'Enter the 14-digit tag ID in hexadecimal.'
                : undefined
            }
          />
        )}
        <FormField label="Lot ID" required>
          {(props) => (
            <Input
              {...props}
              maxLength={64}
              value={lot}
              disabled={busy}
              autoComplete="off"
              onChange={(event) => {
                pending.current?.abort();
                setLot(event.target.value);
                setVerified(false);
              }}
            />
          )}
        </FormField>
        <CheckboxField
          label={tag ? 'Verified stock' : 'Verified blank stock'}
          checked={verified}
          disabled={busy}
          onCheckedChange={(next) => {
            pending.current?.abort();
            setVerified(next === true);
          }}
        />
        {failure ? (
          <p role="alert" className="text-sm text-danger">
            {failure}
          </p>
        ) : null}
      </div>
    </DialogContent>
  );
}
