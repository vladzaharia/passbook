import { Printer } from 'lucide-react';
import type { RequirePractice } from '@/shared/contracts/scan-practice.ts';
import { PRESET_COPY } from '@/shared/copy/scan-practice-presets.ts';
import { MODULES } from '@/shared/staff-training/modules.ts';
import {
  Button,
  Callout,
  Card,
  CardBody,
  CardHeader,
  SegmentedControl,
  toast,
} from '@/web/ui/index.ts';
import { presetOf } from './print-kit-draft.ts';
import { ROLE_LABEL } from './print-kit-steps.tsx';
import { useRequirePractice, useTrainingSetup } from './training-api.ts';

const PRACTICE = [
  { value: 'off', label: 'Off' },
  { value: 'offer', label: 'Offer' },
  { value: 'required', label: 'Required' },
] as const;

/** Training on the session page: the saved kit setup, Require practice and the way into Print staff kit. */
export function TrainingSection({
  sessionId,
  requirePractice,
  canManage,
  onPrint,
}: {
  sessionId: string;
  requirePractice: RequirePractice;
  canManage: boolean;
  onPrint: () => void;
}) {
  const state = useTrainingSetup(sessionId);
  const set = useRequirePractice(sessionId);
  const setup = state.data?.setup ?? null;
  const stale =
    setup?.printedEdition != null &&
    state.data?.currentEdition != null &&
    setup.printedEdition !== state.data.currentEdition;
  const on = setup
    ? MODULES.filter((m) => {
        const inPreset = presetOf(setup.preset)?.modules.includes(m.id) ?? false;
        return (inPreset && !setup.modulesOff.includes(m.id)) || setup.modulesOn.includes(m.id);
      }).length
    : 0;
  const rows: [string, string][] = setup
    ? [
        ['Use', PRESET_COPY[setup.preset].name],
        ['Roles', setup.roles.map((r) => ROLE_LABEL[r]).join(', ')],
        ['Modules', String(on)],
      ]
    : [];
  return (
    <Card>
      <CardHeader
        title="Training"
        actions={
          canManage || setup ? (
            <Button size="sm" variant="ghost" iconStart={<Printer aria-hidden />} onClick={onPrint}>
              {canManage ? (setup ? 'Edit' : 'Print staff kit') : 'Print'}
            </Button>
          ) : undefined
        }
      />
      <CardBody className="grid gap-3">
        {stale ? (
          <Callout
            tone="warning"
            title="Staff kit out of date"
            actionsAside
            actions={
              <Button size="sm" variant="outline" onClick={onPrint}>
                Print again
              </Button>
            }
          />
        ) : null}
        {rows.length ? (
          <dl className="grid gap-2">
            {rows.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-3 text-sm">
                <dt className="text-fg-muted">{label}</dt>
                <dd className="text-right text-fg-strong">{value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-sm">
          <span className="text-fg-muted">Require practice</span>
          {canManage ? (
            <SegmentedControl
              label="Require practice"
              value={requirePractice}
              onValueChange={(v) =>
                set.mutate(v, { onError: (e) => toast.error(e, 'Could not save Require practice') })
              }
              options={PRACTICE}
            />
          ) : (
            <span className="text-fg-strong">
              {PRACTICE.find((p) => p.value === requirePractice)?.label}
            </span>
          )}
        </div>
      </CardBody>
    </Card>
  );
}

/** The session's Require practice value; Offer until the session carries one. */
export const requirePracticeOf = (session: object): RequirePractice => {
  const v = (session as { requirePractice?: unknown }).requirePractice;
  return v === 'off' || v === 'required' ? v : 'offer';
};
