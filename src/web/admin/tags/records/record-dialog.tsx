import { FileCheck2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useMode } from '@/web/lib/mode.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { isStepUp, requestStepUp } from '@/web/lib/step-up.ts';
import {
  Button,
  Callout,
  CheckboxField,
  FileDrop,
  KeyValue,
  useWizard,
  WizardDialog,
} from '@/web/ui/index.ts';
import { downloadText } from '../../passes/csv.ts';
import {
  INVALID_FILE,
  type Manifest,
  type Result,
  readManifest,
  submitManifest,
  taskOf,
} from './manifest.ts';
import { RecordReview } from './record-review.tsx';
import { WriteJobDialog } from './write-job.tsx';
import { WriteStatus } from './write-status.tsx';

const titles = {
  signed: 'Record signed',
  pending: 'Ready for a second administrator',
  approved: 'Revision approved',
  compromised: 'Keys blocked',
};
function receipt(result: Result, orgId: string, onDone: () => void) {
  const handoff = result.state !== 'signed' ? result.file : undefined;
  const label = result.state === 'pending' ? 'Download for review' : 'Save key receipt';
  return {
    title: titles[result.state],
    icon: <FileCheck2 aria-hidden />,
    body:
      result.state === 'signed' ? (
        <div className="grid gap-4">
          <KeyValue
            items={[{ label: 'Record ID', value: result.recordId, mono: true, copy: true }]}
          />
          <WriteStatus
            key={JSON.stringify([orgId, result.jobId, result.recordId])}
            orgId={orgId}
            jobId={result.jobId}
            recordId={result.recordId}
          />
        </div>
      ) : undefined,
    secondary: handoff
      ? {
          label,
          onSelect: () =>
            downloadText(`passbook-${result.state}.json`, handoff, 'application/json'),
        }
      : undefined,
    onDone,
  };
}

export function RecordDialog({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const mode = useMode();
  const { membership } = useOrgScope();
  const [prepare, setPrepare] = useState(false);
  if (
    mode !== 'test' ||
    membership?.orgId !== orgId ||
    !membership.capabilities.includes('org:manage')
  )
    return null;
  const canPrepare = membership.capabilities.includes('passes:operate');
  const key = `${orgId}:${membership.userId}`;
  return prepare && canPrepare ? (
    <WriteJobDialog
      key={key}
      orgId={orgId}
      userId={membership.userId}
      onBack={() => setPrepare(false)}
    />
  ) : (
    <IssuerFile
      key={key}
      orgId={orgId}
      onClose={onClose}
      onPrepare={canPrepare ? () => setPrepare(true) : undefined}
    />
  );
}

function IssuerFile({
  orgId,
  onClose,
  onPrepare,
}: {
  orgId: string;
  onClose: () => void;
  onPrepare: (() => void) | undefined;
}) {
  const [data, setData] = useState<Manifest>();
  const [result, setResult] = useState<Result>();
  const [blocking, setBlocking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const selection = useRef(0);
  const inFlight = useRef(false);
  const block = !!data && taskOf(data) === 'Block keys';
  useEffect(() => {
    const current = new AbortController();
    active.current = current;
    return () => {
      current.abort();
      active.current = null;
    };
  }, []);
  async function pick(file: File) {
    const mine = ++selection.current;
    setBusy(true);
    setFailed(false);
    setData(undefined);
    setBlocking(false);
    try {
      const next = await readManifest(orgId, file);
      if (active.current && mine === selection.current) setData(next);
    } catch {
      // Never display a parse error with fragments of an issuer file.
      if (active.current && mine === selection.current) setFailed(true);
    } finally {
      if (active.current && mine === selection.current) setBusy(false);
    }
  }
  async function send(current: AbortController, version: number, body: Manifest): Promise<void> {
    if (current.signal.aborted || version !== selection.current || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      const answer = await submitManifest(orgId, body, current.signal);
      if (!current.signal.aborted && version === selection.current) {
        ++selection.current;
        setResult(answer);
        setData(undefined);
      }
    } catch (cause) {
      if (current.signal.aborted) return;
      if (!isStepUp(cause)) throw cause;
      // A selected stock file belongs only to this open dialog. Do not register it for replay.
      requestStepUp({ label: 'Offline records' });
    } finally {
      inFlight.current = false;
      if (!current.signal.aborted) setBusy(false);
    }
  }
  const wizard = useWizard({
    open: true,
    steps: [
      { id: 'file', title: 'File', heading: 'Choose an issuer file' },
      { id: 'review', title: 'Review', heading: 'Review the request' },
    ],
    errors: {
      file: data ? undefined : { file: 'Choose a valid file.' },
      review: block && !blocking ? { block: 'Confirm the block.' } : undefined,
    },
    hints: { file: 'Choose an issuer file.', review: 'Confirm the block.' },
    fieldStep: { file: 'file', block: 'review' },
    onFinish: async () => {
      if (data && active.current && (!block || blocking))
        await send(active.current, selection.current, data);
    },
  });
  function clear() {
    ++selection.current;
    setData(undefined);
    setBlocking(false);
  }
  return (
    <WizardDialog
      open
      title="Offline records"
      wizard={wizard}
      busy={busy}
      dirty={!!data && !result}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      finishLabel={data ? taskOf(data) : 'Submit'}
      {...(block ? { finishTone: 'danger' as const } : {})}
      result={result ? receipt(result, orgId, onClose) : undefined}
    >
      {wizard.id === 'file' ? (
        data ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium">{taskOf(data)}</span>
            <Button variant="outline" type="button" onClick={clear}>
              Remove file
            </Button>
          </div>
        ) : (
          <>
            {failed ? <Callout tone="danger">{INVALID_FILE}</Callout> : null}
            <FileDrop
              autoFocus
              label="Choose JSON file"
              accept=".json,application/json"
              invalid={failed}
              disabled={busy}
              onFiles={([file]) => {
                if (file) void pick(file);
              }}
            />
            {onPrepare ? (
              <Button type="button" variant="outline" onClick={onPrepare} disabled={busy}>
                Prepare Basic write
              </Button>
            ) : null}
          </>
        )
      ) : null}
      {wizard.id === 'review' && data ? (
        <>
          <RecordReview data={data} onEdit={() => wizard.go('file')} />
          {block ? (
            <CheckboxField
              label="Block this key set"
              checked={blocking}
              onCheckedChange={(v) => setBlocking(v === true)}
            />
          ) : null}
        </>
      ) : null}
    </WizardDialog>
  );
}
