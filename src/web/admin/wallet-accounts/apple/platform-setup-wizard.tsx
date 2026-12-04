import { KeyRound, RefreshCw, ShieldPlus } from 'lucide-react';
import { useState } from 'react';
import { ChoiceGroup, useWizard, WizardDialog, WizardReview } from '@/web/ui/index.ts';
import { type Slot, useSetupRun, useStartPlatformSlot } from './platform-queries.ts';
import { PlatformRun } from './platform-run.tsx';

const STEPS = [
  { id: 'slot', title: 'Slot', heading: 'Pick a slot' },
  { id: 'review', title: 'Review', heading: 'Check and set up' },
] as const;
type StepId = (typeof STEPS)[number]['id'];

const READY_NEXT: Record<Slot, readonly { title: string; line: string }[]> = {
  root: [
    { title: 'Make it ready', line: 'Push and a device test come first.' },
    { title: 'Make it the default', line: 'New passes sign with it.' },
  ],
  // The server provisions the device test slot for device tests only; it can never be the default.
  devtest: [{ title: 'Use it for device tests', line: 'Workbench device tests sign with it.' }],
};

export const SLOTS: Record<Slot, { label: string; id: string }> = {
  root: { label: 'Root', id: 'pass.mobile.passbook' },
  devtest: { label: 'Device test', id: 'pass.mobile.passbook.devtest' },
};

/** Sets up a platform slot through the connector; the result is the run, live. */
export function PlatformSetupWizard({
  open,
  onOpenChange,
  slots,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The slots with no identity yet. */
  slots: readonly Slot[];
}) {
  const start = useStartPlatformSlot();
  const [picked, setPicked] = useState<Slot | undefined>();
  const [runId, setRunId] = useState<string>();
  const run = useSetupRun(runId ?? null).data;
  const slot = picked ?? (slots.length === 1 ? slots[0] : undefined);
  const w = useWizard<StepId>({
    open,
    steps: STEPS.map((s) => ({
      ...s,
      ...(s.id === 'slot' && slot ? { summary: SLOTS[slot].label } : {}),
    })),
    errors: { slot: slot ? undefined : { slot: 'Pick a slot.' } },
    hints: { slot: 'Pick a slot.' },
    fieldStep: { slot: 'slot' },
    onFinish: async () => {
      if (slot) setRunId((await start.mutateAsync(slot)).id);
    },
  });
  const ready = run?.state === 'succeeded';
  const failed = run?.state === 'failed' || run?.state === 'cancelled';
  return (
    <WizardDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Set up identity"
      wizard={w}
      dirty={picked !== undefined}
      finishLabel="Set up"
      busy={start.isPending}
      onClose={() => {
        setPicked(undefined);
        setRunId(undefined);
      }}
      result={
        runId
          ? {
              title: ready ? 'Identity ready' : failed ? 'Setup failed' : 'Setting up',
              icon: <ShieldPlus aria-hidden />,
              ...(ready || failed ? {} : { line: 'Apple takes a few minutes.' }),
              ...(ready ? {} : { kind: 'notice' as const }),
              ...(ready && slot ? { next: READY_NEXT[slot] } : {}),
              body: <PlatformRun runId={runId} />,
              onDone: () => onOpenChange(false),
            }
          : undefined
      }
    >
      {w.id === 'slot' ? (
        <ChoiceGroup<Slot>
          label="Slot"
          idPrefix="platform-slot"
          error={w.errors.slot}
          value={slot}
          onChange={setPicked}
          onCommit={w.next}
          sections={[
            {
              options: slots.map((s) => ({
                value: s,
                label: SLOTS[s].label,
                line: SLOTS[s].id,
                icon: ShieldPlus,
              })),
            },
          ]}
        />
      ) : null}
      {w.id === 'review' && slot ? (
        <WizardReview<StepId>
          onEdit={w.go}
          sections={[
            {
              id: 'slot',
              title: 'Slot',
              rows: [{ icon: ShieldPlus, title: SLOTS[slot].label, line: SLOTS[slot].id }],
            },
          ]}
          consequences={[
            { icon: KeyRound, text: "PassBook makes the certificate in Apple's account." },
            { icon: RefreshCw, text: 'It renews itself before it expires.' },
          ]}
        />
      ) : null}
    </WizardDialog>
  );
}
