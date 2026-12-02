import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { z } from 'zod';
import type { AgreementCreateSchema } from '@/shared/contracts/scan-agreements.ts';
import { FormDialog, SegmentedControl, toast, useFormErrors } from '@/web/ui/index.ts';
import { AgreementFields } from './agreement-fields.tsx';
import { useCreateAgreement } from './api.ts';
import { AGREEMENT_COPY } from './copy.ts';
import { draftErrors, emptyDraft, versionBody } from './draft.ts';

type Kind = z.input<typeof AgreementCreateSchema>['kind'];

/** Creates the agreement and its first version as a draft, then opens it. */
export function AgreementDialog({ orgId, onClose }: { orgId: string; onClose: () => void }) {
  const navigate = useNavigate();
  const create = useCreateAgreement(orgId);
  const [draft, setDraft] = useState(emptyDraft);
  const [kind, setKind] = useState<Kind>('agreement');
  const errors = draftErrors(draft);
  const check = useFormErrors(errors);
  const dirty = draft.title !== '' || draft.body !== '';

  async function submit() {
    if (Object.keys(errors).length) return;
    const { agreement, versionError } = await create.mutateAsync({
      agreement: { kind, title: draft.title.trim(), minors: draft.minors },
      version: versionBody(draft),
    });
    // The agreement exists; open it so the text can be saved from there.
    if (versionError) toast.error(versionError, 'Could not save the text');
    onClose();
    void navigate({
      to: '/admin/o/$orgId/scanning/agreements/$agreementId',
      params: { orgId, agreementId: agreement.id },
    });
  }

  return (
    <FormDialog
      open
      size="lg"
      onOpenChange={(open) => !open && onClose()}
      title={AGREEMENT_COPY.newAgreement}
      dirty={dirty}
      check={check}
      busy={create.isPending}
      onSubmit={submit}
      submitLabel="Save draft"
    >
      <div className="grid gap-2">
        <span className="text-sm font-medium text-fg-strong">Kind</span>
        <SegmentedControl
          label="Kind"
          options={[
            { value: 'agreement', label: AGREEMENT_COPY.kind.agreement },
            { value: 'waiver', label: AGREEMENT_COPY.kind.waiver },
          ]}
          value={kind}
          onValueChange={setKind}
        />
      </div>
      <AgreementFields draft={draft} onChange={setDraft} errors={check.errors} />
    </FormDialog>
  );
}
