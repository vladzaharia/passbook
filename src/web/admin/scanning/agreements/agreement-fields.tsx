import { AGREEMENT_BODY_MAX } from '@/shared/contracts/scan-agreements.ts';
import { cn } from '@/web/lib/cn.ts';
import { formatCount } from '@/web/lib/format.ts';
import { FormField, Input, SegmentedControl, Textarea } from '@/web/ui/index.ts';
import { AGREEMENT_COPY } from './copy.ts';
import type { AgreementDraft } from './draft.ts';

const MINORS = [
  { value: 'none', label: AGREEMENT_COPY.minors.none },
  { value: 'guardian', label: AGREEMENT_COPY.minors.guardian },
] as const;

/** Characters used out of the limit; red once over. */
export function BodyCount({ length }: { length: number }) {
  return (
    <p
      data-testid="body-count"
      className={cn(
        'mt-1 text-right text-xs tabular-nums',
        length > AGREEMENT_BODY_MAX ? 'text-danger' : 'text-fg-muted',
      )}
    >
      {formatCount(length)} / {formatCount(AGREEMENT_BODY_MAX)}
    </p>
  );
}

/** Title, who signs and the words: one set of fields for the create dialog and the editor. */
export function AgreementFields({
  draft,
  onChange,
  errors,
  disabled,
  withMinors = true,
  withReaccept,
}: {
  draft: AgreementDraft;
  onChange: (next: AgreementDraft) => void;
  errors: { title?: string | undefined; body?: string | undefined };
  disabled?: boolean;
  withMinors?: boolean;
  withReaccept?: boolean;
}) {
  const set = (patch: Partial<AgreementDraft>) => onChange({ ...draft, ...patch });
  return (
    <>
      <FormField label="Title" required error={errors.title}>
        {(props) => (
          <Input
            {...props}
            data-autofocus
            value={draft.title}
            maxLength={80}
            disabled={disabled}
            onChange={(event) => set({ title: event.target.value })}
          />
        )}
      </FormField>
      {withMinors ? (
        <div className="grid gap-2">
          <span className="text-sm font-medium text-fg-strong">Minors</span>
          <SegmentedControl
            label="Minors"
            options={disabled ? MINORS.map((o) => ({ ...o, disabled: true })) : MINORS}
            value={draft.minors}
            onValueChange={(minors) => set({ minors })}
          />
        </div>
      ) : null}
      {withReaccept ? (
        <div className="grid gap-2">
          <span className="text-sm font-medium text-fg-strong">New version</span>
          <SegmentedControl
            label="New version"
            options={[
              { value: 'ask', label: AGREEMENT_COPY.reaccept.ask, disabled },
              { value: 'never', label: AGREEMENT_COPY.reaccept.never, disabled },
            ]}
            value={draft.requiresReaccept ? 'ask' : 'never'}
            onValueChange={(v) => set({ requiresReaccept: v === 'ask' })}
          />
        </div>
      ) : null}
      <FormField label="Text" required error={errors.body}>
        {(props) => (
          <>
            <Textarea
              {...props}
              rows={12}
              value={draft.body}
              disabled={disabled}
              onChange={(event) => set({ body: event.target.value })}
            />
            <BodyCount length={draft.body.length} />
          </>
        )}
      </FormField>
    </>
  );
}
