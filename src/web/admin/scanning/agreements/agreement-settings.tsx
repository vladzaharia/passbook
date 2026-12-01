import { useState } from 'react';
import type { Agreement } from '@/shared/contracts/scan-agreements.ts';
import { agreementSettingsConfirm } from '@/web/lib/confirms-agreements.ts';
import {
  ConfirmDialog,
  FormDialog,
  FormField,
  Input,
  SegmentedControl,
  toast,
  useFormErrors,
} from '@/web/ui/index.ts';
import { usePatchAgreement } from './api.ts';
import { AGREEMENT_COPY } from './copy.ts';

const MINORS = [
  { value: 'none', label: AGREEMENT_COPY.minors.none },
  { value: 'guardian', label: AGREEMENT_COPY.minors.guardian },
] as const;

/** The agreement's own title and minors rule. Applies to kiosks at once, so it saves apart from any draft. */
export function AgreementSettings({
  agreement,
  onClose,
}: {
  agreement: Agreement;
  onClose: () => void;
}) {
  const patch = usePatchAgreement();
  const [title, setTitle] = useState(agreement.title);
  const [minors, setMinors] = useState(agreement.minors);
  const [confirming, setConfirming] = useState(false);
  const trimmed = title.trim();
  const check = useFormErrors(
    trimmed === '' || trimmed.length > 80 ? { title: AGREEMENT_COPY.titleError } : {},
  );
  const dirty = trimmed !== agreement.title || minors !== agreement.minors;

  // Kiosks only ask for a published version: before one exists there is nothing live to change.
  const live = agreement.current !== null;
  async function apply() {
    await patch.mutateAsync({ id: agreement.id, body: { title: trimmed, minors } });
    toast.success('Settings saved');
    onClose();
  }
  async function save() {
    if (!dirty) return onClose();
    if (live) setConfirming(true);
    else await apply();
  }

  return (
    <>
      <FormDialog
        open
        size="md"
        onOpenChange={(open) => !open && onClose()}
        title={AGREEMENT_COPY.settings}
        dirty={dirty}
        check={check}
        onSubmit={save}
        submitLabel="Save"
      >
        <FormField label="Title" required error={check.errors.title}>
          {(props) => (
            <Input
              {...props}
              data-autofocus
              value={title}
              maxLength={80}
              onChange={(event) => setTitle(event.target.value)}
            />
          )}
        </FormField>
        <div className="grid gap-2">
          <span className="text-sm font-medium text-fg-strong">Minors</span>
          <SegmentedControl
            label="Minors"
            options={MINORS}
            value={minors}
            onValueChange={setMinors}
          />
        </div>
      </FormDialog>
      {confirming ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => !open && setConfirming(false)}
          {...agreementSettingsConfirm(agreement.title)}
          onConfirm={apply}
        />
      ) : null}
    </>
  );
}
