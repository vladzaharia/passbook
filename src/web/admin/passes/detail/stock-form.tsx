import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  AssignedCarrierSchema,
  type CarrierStock,
  type Handoff,
  HandoffResultSchema,
} from '@/shared/contracts/carriers.ts';
import type { PassDetailDto } from '@/shared/contracts/passes.ts';
import { api } from '@/web/lib/api.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import {
  Button,
  CopyButton,
  DateTimeField,
  type DateTimeValue,
  DialogContent,
  FormField,
  Select,
} from '@/web/ui/index.ts';
import { passKeys } from '../api.ts';
import { localToIso } from '../schema-form/datetime.ts';

type Props = {
  stock: CarrierStock;
  pass: PassDetailDto;
  zone: string;
  base: string;
  signal: AbortSignal;
  close: () => void;
  current: () => boolean;
  previous: (() => void) | undefined;
  next: (() => void) | undefined;
};

export function StockForm({
  stock,
  pass,
  zone,
  base,
  signal,
  close,
  current,
  previous,
  next,
}: Props) {
  const [choice, setChoice] = useState('');
  const [kind, setKind] = useState<'bearer' | 'loan'>();
  const [relationship, setRelationship] = useState('');
  const [expiry, setExpiry] = useState<DateTimeValue | null>({ local: '', zone });
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [result, setResult] = useState<HandoffResult | 'issued'>();
  const client = useQueryClient();
  const card = stock.cards.find((c) => c.carrierId === choice);
  const recipient = stock.beneficiaries.find((b) => b.relationshipId === relationship);
  const expiresAt = expiry ? Date.parse(localToIso(expiry.local, expiry.zone) ?? '') : NaN;
  const ready = !!card && (stock.anonymous ? !!kind && expiresAt > Date.now() : !!recipient);

  useEffect(() => {
    if (!result || result === 'issued') return;
    const timer = setTimeout(close, Math.max(0, result.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [result, close]);

  async function submit() {
    if (!ready || busy || !card || signal.aborted) return;
    if (!current()) return close();
    setBusy(true);
    const target = {
      carrierId: card.carrierId,
      expectedGeneration: card.expectedGeneration,
      passId: pass.id,
    };
    try {
      const answer =
        stock.anonymous && kind
          ? await api
              .post(
                `${base}/issues`,
                AssignedCarrierSchema,
                { ...target, kind, expiresAt },
                { signal },
              )
              .then(() => 'issued' as const)
          : await api.post(
              `${base}/handoffs`,
              HandoffResultSchema,
              { ...target, relationshipId: relationship } satisfies Handoff,
              { signal },
            );
      if (signal.aborted) return;
      if (!current()) return close();
      setResult(answer);
      void client.invalidateQueries({ queryKey: passKeys.detail(pass.id) });
    } catch {
      if (!signal.aborted) setFailed(true);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  if (result)
    return (
      <DialogContent
        title={result === 'issued' ? 'Card issued' : 'Card handoff code'}
        footer={<Button onClick={close}>Done</Button>}
      >
        <div className="grid min-w-0 gap-3">
          <strong>
            {card?.profile === 'sun' ? 'TrueTag' : 'Basic card'} · •• {card?.hint}
          </strong>
          {result === 'issued' ? (
            <span>Expires {formatDateTimeIn(expiresAt, expiry?.zone ?? zone)}</span>
          ) : (
            <>
              <span className="break-all text-sm">{result.handoff}</span>
              <CopyButton label="Copy handoff code" value={result.handoff} />
              <span>Expires {formatDateTimeIn(result.expiresAt, zone)}</span>
            </>
          )}
        </div>
      </DialogContent>
    );
  const empty = !stock.cards.length
    ? 'No prepared cards'
    : !stock.anonymous && !stock.beneficiaries.length
      ? 'No linked beneficiary'
      : null;
  if (empty || failed)
    return (
      <DialogContent title="Issue Test card" footer={<Button onClick={close}>Close</Button>}>
        <p role={failed ? 'alert' : 'status'}>
          {failed ? 'Card unavailable. Check stock before trying again.' : empty}
        </p>
      </DialogContent>
    );

  return (
    <DialogContent
      title="Issue Test card"
      footer={
        <>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={!ready} loading={busy} onClick={() => void submit()}>
            {stock.anonymous ? 'Issue card' : 'Create handoff'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 min-w-0">
        <FormField label="Prepared card">
          {(props) => (
            <Select
              {...props}
              disabled={busy}
              value={choice}
              onValueChange={setChoice}
              options={stock.cards.map((c) => ({
                value: c.carrierId,
                label: `${c.profile === 'sun' ? 'TrueTag' : 'Basic'} · •• ${c.hint}${c.label ? ` · ${c.label}` : ''}`,
              }))}
            />
          )}
        </FormField>
        {previous || next ? (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" disabled={busy || !previous} onClick={previous}>
              Previous cards
            </Button>
            <Button size="sm" variant="ghost" disabled={busy || !next} onClick={next}>
              Next cards
            </Button>
          </div>
        ) : null}
        {stock.anonymous ? (
          <>
            <FormField label="Assignment">
              {(props) => (
                <Select
                  {...props}
                  disabled={busy}
                  value={kind ?? ''}
                  options={[
                    { label: 'Bearer', value: 'bearer' },
                    { label: 'Loan', value: 'loan' },
                  ]}
                  onValueChange={(value) => setKind(value === 'loan' ? 'loan' : 'bearer')}
                />
              )}
            </FormField>
            <FormField
              label="Expires"
              error={
                expiry?.local && !(expiresAt > Date.now()) ? 'Choose a future time.' : undefined
              }
            >
              {(props) => (
                <DateTimeField
                  {...props}
                  defaultZone={zone}
                  value={expiry}
                  onChange={(value) => {
                    if (!busy) setExpiry(value);
                  }}
                />
              )}
            </FormField>
          </>
        ) : (
          <FormField label="Beneficiary">
            {(props) => (
              <Select
                {...props}
                disabled={busy}
                value={relationship}
                onValueChange={setRelationship}
                options={stock.beneficiaries.map((b) => ({
                  label: b.slot === 'self' ? 'Pass holder' : b.slot,
                  value: b.relationshipId,
                }))}
              />
            )}
          </FormField>
        )}
      </div>
    </DialogContent>
  );
}
type HandoffResult = import('zod').infer<typeof HandoffResultSchema>;
