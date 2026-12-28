import { Monitor } from 'lucide-react';
import { useState } from 'react';
import { useMode } from '@/web/lib/mode.ts';
import { zoneOptions } from '@/web/lib/timezones.ts';
import { IncludedGate } from '@/web/ui/included-gate.tsx';
import {
  Button,
  FormField,
  Input,
  SectionHead,
  SegmentedControl,
  Select,
  SwitchRow,
} from '@/web/ui/index.ts';
import { CheckInFields } from '../check-in-fields.tsx';
import { IDENTIFY_LABEL, IDENTIFY_OPTIONS } from '../identify-copy.ts';
import { APPROVALS_KEY, useEntitled } from '../plan-gate.ts';
import { useNfcReaderOption } from '../reader-options.ts';
import { BasicConfirmation } from '../scanners/basic-confirmation.tsx';
import { AdmitsPicker } from './admits-picker.tsx';
import { AdmitsRules } from './admits-rules.tsx';
import type { SessionDraft as ScannerDraft } from './draft.ts';
import { SessionAccessFields } from './session-access-fields.tsx';
import { SessionCustomerFields } from './session-customer-fields.tsx';
import { SessionHoursFields } from './session-hours-fields.tsx';
import { SessionOfflineFields } from './session-offline-fields.tsx';
import { SessionRequestsFields } from './session-requests-fields.tsx';
import { SessionRuleTiles } from './session-rule-tiles.tsx';
import { SessionStaff } from './session-staff-fields.tsx';
import type { SessionBodyId } from './session-steps.ts';

function SessionScope({
  draft,
  set,
  errors,
}: {
  draft: ScannerDraft;
  set: (patch: Partial<ScannerDraft>) => void;
  errors: Errors;
}) {
  return (
    <div className="grid gap-4">
      <FormField label="Session name" required error={errors.name}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder="Membership entrance"
            maxLength={80}
          />
        )}
      </FormField>
      <FormField label="Time zone">
        {(p) => (
          <Select
            {...p}
            value={draft.timeZone}
            options={zoneOptions()}
            onValueChange={(timeZone) => set({ timeZone })}
          />
        )}
      </FormField>
      <SessionHoursFields draft={draft} set={set} />
      <AdmitsPicker
        orgId={draft.orgId}
        any={draft.accepts === 'all'}
        templateIds={draft.templateIds}
        eventIds={draft.eventIds}
        onAnyChange={(any) => set({ accepts: any ? 'all' : 'templates' })}
        onChange={set}
      />
      {errors.accepts ? <p className="-mt-2 text-xs text-danger">{errors.accepts}</p> : null}
      {draft.accepts === 'all' ? null : (
        <AdmitsRules orgId={draft.orgId} templateIds={draft.templateIds} cap={draft.checkIn} />
      )}
    </div>
  );
}
function SessionDefaults({
  draft,
  set,
}: {
  draft: ScannerDraft;
  set: (patch: Partial<ScannerDraft>) => void;
}) {
  const nfc = useNfcReaderOption(draft.orgId);
  return (
    <SectionHead icon={Monitor} title="Device defaults" id="session-defaults">
      <SegmentedControl
        label="On scan, tap or entered code"
        value={draft.flow}
        onValueChange={(flow) => set({ flow })}
        options={[
          { value: 'auto', label: 'Check in automatically' },
          { value: 'choose', label: 'Review before check-in' },
        ]}
      />
      <FormField label="Default reader">
        {(p) => (
          <Select
            {...p}
            value={draft.reader}
            onValueChange={(v) => set({ reader: v as ScannerDraft['reader'] })}
            options={[
              { value: 'none', label: 'Camera' },
              { value: 'barcode', label: 'Hardware / keyboard scanner' },
              nfc,
            ]}
          />
        )}
      </FormField>
      <SwitchRow
        label="Name search"
        checked={draft.lookup}
        onCheckedChange={(lookup) => set({ lookup })}
      />
      <FormField label={IDENTIFY_LABEL}>
        {() => (
          <SegmentedControl
            label={IDENTIFY_LABEL}
            value={draft.identify}
            onValueChange={(identify) => set({ identify })}
            options={IDENTIFY_OPTIONS}
            block
          />
        )}
      </FormField>
    </SectionHead>
  );
}

export type Errors = Record<string, string | undefined>;

/** One step's body: the same for New session, Duplicate and Session rules. */
export function SessionFields({
  draft,
  set,
  step,
  errors = {},
}: {
  draft: ScannerDraft;
  set: (patch: Partial<ScannerDraft>) => void;
  step: SessionBodyId;
  errors?: Errors;
}) {
  const mode = useMode();
  if (step === 'passes') return <SessionScope draft={draft} set={set} errors={errors} />;
  if (step === 'rules')
    return (
      <>
        <SessionRuleTiles rules={draft.checkIn} onChange={(checkIn) => set({ checkIn })} />
        <CheckInFields
          hideType
          orgId={draft.orgId}
          timeZone={draft.timeZone}
          rules={draft.checkIn}
          onChange={(checkIn) => set({ checkIn })}
        />
        <SessionOfflineFields draft={draft} set={set} />
        {mode === 'test' ? (
          <BasicConfirmation tags={draft.tags} onChange={(tags) => set({ tags })} />
        ) : null}
      </>
    );
  if (step === 'access') return <SessionAccessFields draft={draft} set={set} />;
  if (step === 'customer') return <SessionCustomerFields draft={draft} set={set} />;
  if (step === 'requests') return <RequestsStep draft={draft} set={set} />;
  return (
    <>
      <SessionDefaults draft={draft} set={set} />
      <SessionStaff draft={draft} set={set} />
    </>
  );
}

function RequestsStep({
  draft,
  set,
}: {
  draft: ScannerDraft;
  set: (patch: Partial<ScannerDraft>) => void;
}) {
  const entitled = useEntitled(draft.orgId, APPROVALS_KEY);
  const [gate, setGate] = useState(false);
  if (gate)
    return (
      <div className="grid gap-4">
        <IncludedGate feature={APPROVALS_KEY} orgId={draft.orgId} />
        <Button variant="ghost" className="justify-self-start" onClick={() => setGate(false)}>
          Back
        </Button>
      </div>
    );
  return (
    <SessionRequestsFields
      draft={draft}
      set={set}
      onGated={entitled ? undefined : () => setGate(true)}
    />
  );
}
