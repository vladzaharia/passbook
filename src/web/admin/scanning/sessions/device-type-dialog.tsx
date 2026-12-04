import { useEffect, useState } from 'react';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { DEVICE_TYPE_COPY } from '@/shared/copy/scan-device-types.ts';
import { type DeviceType, typeOf } from '@/shared/scan-roles.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { IncludedGate } from '@/web/ui/included-gate.tsx';
import { Callout, useWizard, WizardDialog } from '@/web/ui/index.ts';
import { useBulkSwitchType } from './api.ts';
import { planOption, ReviewStep, TypeStep } from './device-type-steps.tsx';

type StepId = 'type' | 'review';

/** Change the type of one or many devices: pick, review what a dry run found, apply. */
export function DeviceTypeDialog({
  sessionId,
  orgId,
  devices,
  onClose,
}: {
  sessionId: string;
  orgId: string;
  devices: readonly ScanningDevice[];
  onClose: () => void;
}) {
  const [type, setType] = useState<DeviceType>();
  const dry = useBulkSwitchType(sessionId);
  const apply = useBulkSwitchType(sessionId);
  const ids = devices.map((d) => d.id);
  const locked = type ? planOption(devices, type) : undefined;
  const results = dry.data?.devices ?? [];
  const allowed = results.filter((r) => !r.refusal);
  const w = useWizard<StepId>({
    open: true,
    steps: [
      { id: 'type', title: 'Type', summary: type ? DEVICE_TYPE_COPY.names[type] : undefined },
      { id: 'review', title: 'Review' },
    ],
    errors: {
      type: !type
        ? { type: 'Choose a type.' }
        : locked
          ? { type: DEVICE_TYPE_COPY.reasons.plan }
          : undefined,
      review: dry.isError
        ? { check: 'Check failed.' }
        : dry.data
          ? allowed.length
            ? undefined
            : { none: 'None can change.' }
          : { wait: 'Checking.' },
    },
    hints: { type: 'Choose a type.', review: 'None can change.' },
    fieldStep: {},
    onFinish: async () => {
      if (!type) return;
      await apply.mutateAsync({ deviceIds: allowed.map((r) => r.id), type });
      onClose();
    },
  });
  const { mutate } = dry;
  const key = ids.join(',');
  useEffect(() => {
    if (w.id === 'review' && type) mutate({ deviceIds: key.split(','), type, dryRun: true });
  }, [w.id, type, key, mutate]);
  const names = new Map(devices.map((d) => [d.id, d.name]));
  const current = new Map(
    devices.map((d) => [d.id, typeOf(d.deviceRole, d.effectiveSurface ?? d.surface)]),
  );
  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Change type"
      wizard={w}
      finishLabel={`Change ${allowed.length || ''} ${allowed.length === 1 ? 'device' : 'devices'}`.replace(
        '  ',
        ' ',
      )}
      busy={apply.isPending}
    >
      {w.id === 'type' ? (
        <div className="grid gap-4">
          <TypeStep devices={devices} value={type} onChange={setType} />
          {locked?.key ? <IncludedGate feature={locked.key} orgId={orgId} /> : null}
        </div>
      ) : dry.isError ? (
        <Callout tone="danger">{errorMessage(dry.error)}</Callout>
      ) : type && dry.data ? (
        <ReviewStep type={type} results={results} names={names} current={current} />
      ) : (
        <p className="text-sm text-fg-muted" role="status">
          Checking {ids.length} {ids.length === 1 ? 'device' : 'devices'}
        </p>
      )}
    </WizardDialog>
  );
}
