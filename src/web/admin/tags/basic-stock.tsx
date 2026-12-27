import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { CommissionedSchema, CommissionSchema } from '@/shared/contracts/carriers.ts';
import type { Tag } from '@/shared/contracts/nfc-tags.ts';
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
import { TagCode } from './tag-code.tsx';
import { tagName } from './words.ts';

export function BasicStock({ tag }: { tag: Tag }) {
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
      orgId={membership.orgId}
      userId={membership.userId}
    />
  );
}

function Registration({ tag, orgId, userId }: { tag: Tag; orgId: string; userId: string }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [registered, setRegistered] = useState(false);
  return registered ? (
    <p role="status" className="text-sm text-fg-strong">
      Test stock registered
    </p>
  ) : (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Register Test stock
      </Button>
      {open ? (
        <Dialog open onOpenChange={setOpen}>
          <StockForm
            tag={tag}
            orgId={orgId}
            current={() => canMutatePass(client, { orgId, mode: 'test' }, userId)}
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

function StockForm({
  tag,
  orgId,
  current,
  close,
  done,
}: {
  tag: Tag;
  orgId: string;
  current: () => boolean;
  close: () => void;
  done: () => void;
}) {
  const [lot, setLot] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const body = CommissionSchema.safeParse({
    tagId: tag.id,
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
        setFailed(false);
        try {
          const result = await api.post(
            `/api/v1/nfc/orgs/${encodeURIComponent(orgId)}/carriers`,
            CommissionedSchema,
            body.data,
            { signal: task.signal },
          );
          if (task.signal.aborted) return;
          if (!current()) return close();
          if (result.state === 'commissioned' && result.generation === 0) done();
          else setFailed(true);
        } catch (cause) {
          if (task.signal.aborted) return;
          if (isStepUp(cause)) requestStepUp({ label: 'Register Test stock' });
          else setFailed(true);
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
      title="Register Test stock"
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
        <KeyValue
          items={[
            { label: 'Basic', value: tagName(tag) },
            { label: 'Code', value: <TagCode hint={tag.hint} /> },
          ]}
        />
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
                setFailed(false);
              }}
            />
          )}
        </FormField>
        <CheckboxField
          label="Verified stock"
          checked={verified}
          disabled={busy}
          onCheckedChange={(next) => {
            pending.current?.abort();
            setVerified(next === true);
          }}
        />
        {failed ? (
          <p role="alert" className="text-sm text-danger">
            Card unavailable. Check stock before trying again.
          </p>
        ) : null}
      </div>
    </DialogContent>
  );
}
