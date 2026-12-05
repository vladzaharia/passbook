import { Building2, Clock, FileKey, Globe, PenLine } from 'lucide-react';
import type { ReactNode } from 'react';
import { ENTITY } from '@/web/lib/entities.ts';
import { Combobox, FormField, Input, SwitchRow, WizardReview } from '@/web/ui/index.ts';
import { WARN_DAYS } from './expiry.tsx';
import { InfoTip } from './info-tip.tsx';
import type { UploadDraft } from './upload-input.ts';

export const PLATFORM = 'platform';

export const STEPS = [
  { id: 'identity', title: 'Identity', heading: 'Name the identity' },
  { id: 'certificate', title: 'Certificate', heading: 'Add the certificate' },
  { id: 'review', title: 'Review', heading: 'Check and upload' },
] as const;
export type StepId = (typeof STEPS)[number]['id'];

export const HINTS: Partial<Record<StepId, string>> = {
  identity: 'Name the identity.',
  certificate: 'Add the certificate.',
};

/** Where a server field error is fixed. */
export const FIELD_STEP: Record<string, StepId> = {
  label: 'identity',
  orgId: 'identity',
  nfcEnabled: 'identity',
  pkcs12Base64: 'certificate',
  pkcs12Password: 'certificate',
  certificatePem: 'certificate',
  privateKeyPem: 'certificate',
};

type Errors = Record<string, string | undefined>;

export interface Owner {
  value: string;
  label: string;
}

export function IdentityStep({
  draft,
  owners,
  org,
  nfc,
  errors,
  onLabel,
  onOrg,
  onNfc,
}: {
  draft: UploadDraft;
  owners: Owner[];
  org: string;
  nfc: boolean;
  errors: Errors;
  onLabel: (label: string) => void;
  onOrg: (org: string) => void;
  onNfc: (nfc: boolean) => void;
}) {
  return (
    <>
      <FormField label="Label" required error={errors.label}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            autoComplete="off"
            value={draft.label}
            onChange={(e) => onLabel(e.target.value)}
          />
        )}
      </FormField>
      <FormField label="Owner" required error={errors.orgId}>
        {(p) => (
          <Combobox
            {...p}
            options={owners.map((o) => ({ ...o, icon: ownerIcon(o.value) }))}
            value={org}
            onValueChange={onOrg}
            searchPlaceholder="Search owners"
          />
        )}
      </FormField>
      <SwitchRow
        label={
          <span className="inline-flex items-center gap-1.5">
            NFC
            <InfoTip label="About NFC">Lets passes signed with it carry NFC tags.</InfoTip>
          </span>
        }
        checked={nfc}
        onCheckedChange={onNfc}
      />
    </>
  );
}

function ownerIcon(value: string): ReactNode {
  const Icon = value === PLATFORM ? Globe : Building2;
  return <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />;
}

export function UploadReview({
  draft,
  ownerLabel,
  nfc,
  onEdit,
}: {
  draft: UploadDraft;
  ownerLabel: string;
  nfc: boolean;
  onEdit: (step: StepId) => void;
}) {
  const Entity = ENTITY.identity.icon;
  const p12 = draft.mode === 'p12';
  return (
    <WizardReview<StepId>
      onEdit={onEdit}
      sections={[
        {
          id: 'identity',
          title: 'Identity',
          rows: [
            {
              icon: Entity,
              title: draft.label.trim(),
              line: ownerLabel,
              meta: nfc ? 'NFC' : undefined,
            },
          ],
        },
        {
          id: 'certificate',
          title: 'Certificate',
          rows: [
            {
              icon: FileKey,
              title: p12 ? (draft.p12?.name ?? '') : 'Certificate and key',
              line: p12 ? '.p12 file' : 'PEM',
            },
          ],
        },
      ]}
      consequences={[
        { icon: PenLine, text: 'Passes sign with it once an organization picks it.' },
        { icon: Clock, text: `It shows as expiring ${WARN_DAYS} days before.` },
      ]}
    />
  );
}
