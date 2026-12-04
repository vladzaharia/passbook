import { useEffect, useRef, useState } from 'react';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { DEVICE_TYPE_COPY } from '@/shared/copy/scan-device-types.ts';
import { type DeviceType, typeOf } from '@/shared/scan-roles.ts';
import { ApiError, errorMessage, UserMessageError } from '@/web/lib/errors.ts';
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
  /** `applied` is true after a successful change, false on cancel. */
  onClose: (applied: boolean) => void;
}) {
  const [type, setType] = useState<DeviceType>();
  const dry = useBulkSwitchType(sessionId);
  const apply = useBulkSwitchType(sessionId);
  const ids = devices.map((d) => d.id);
  const names = new Map(devices.map((d) => [d.id, d.name]));
  // One key per request body: a retry of the same change reuses it, a changed body gets its own.
  const idem = useRef<{ sig: string; key: string } | undefined>(undefined);
  const keyFor = (sig: string) => {
    if (idem.current?.sig !== sig) idem.current = { sig, key: crypto.randomUUID() };
    return idem.current.key;
  };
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
      const deviceIds = allowed.map((r) => r.id);
      try {
        await apply.mutateAsync({
          body: { deviceIds, type },
          key: keyFor(`${type}:${deviceIds.join(',')}`),
        });
      } catch (cause) {
        if (cause instanceof ApiError && cause.devices.length) {
          mutate({ body: { deviceIds: key.split(','), type, dryRun: true } });
          const who = cause.devices.map((d) => names.get(d.id) ?? d.id).join(', ');
          throw new UserMessageError(`Refused: ${who}. Review is updated.`);
        }
        throw cause;
      }
      onClose(true);
    },
  });
  const { mutate, reset } = dry;
  const key = ids.join(',');
  useEffect(() => {
    if (w.id === 'review' && type) {
      mutate({ body: { deviceIds: key.split(','), type, dryRun: true } });
    }
  }, [w.id, type, key, mutate]);
  const current = new Map(
    devices.map((d) => [d.id, typeOf(d.deviceRole, d.effectiveSurface ?? d.surface)]),
  );
  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose(false)}
      title="Change type"
      wizard={w}
      finishLabel={finishLabel(allowed.length)}
      busy={apply.isPending}
    >
      {w.id === 'type' ? (
        <div className="grid gap-4">
          <TypeStep
            devices={devices}
            value={type}
            onChange={(next) => {
              reset();
              setType(next);
            }}
          />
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

function finishLabel(n: number) {
  const noun = n === 1 ? 'device' : 'devices';
  return n ? `Change ${n} ${noun}` : `Change ${noun}`;
}
