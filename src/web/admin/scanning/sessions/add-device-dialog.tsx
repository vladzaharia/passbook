import { QrCode, ShieldCheck } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { ScanInputPin, ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { IncludedGate } from '@/web/ui/included-gate.tsx';
import {
  Button,
  FormField,
  Input,
  QueryFailed,
  RadioGroup,
  Select,
  useWizard,
  WizardDialog,
  WizardReview,
} from '@/web/ui/index.ts';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { type Pairing, PairingFace } from '../pairing-face.tsx';
import { APPROVALS_KEY, useEntitled } from '../plan-gate.ts';
import { useZones } from '../zones/zones-api.ts';
import {
  ADD_STEPS,
  type AddDeviceDraft,
  type AddStepId,
  addDeviceBody,
  addErrors,
  emptyAddDraft,
} from './add-device-draft.ts';
import { KindTiles } from './add-device-kind.tsx';
import { useAddSessionDevice } from './api.ts';
import { useSessionStaff } from './session-live.ts';
import { AlertFields, SignInFields } from './staff-device-fields.tsx';
import { SurfacePicker } from './surface-picker.tsx';

/** `base`, else `base 2`, `base 3`... cut to the 40 characters a device name takes. */
export function freeName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` ${n}`;
    const name = `${base.slice(0, 40 - suffix.length).trimEnd()}${suffix}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}

/** Holds Next on the step whose gate shows; `wait` never turns another step invalid. */
function gateErrors(base: ReturnType<typeof addErrors>, at: AddStepId | undefined) {
  if (!at) return base;
  return {
    ...base,
    [at]: { ...(base as Record<string, object | undefined>)[at], wait: 'Not in your plan.' },
  };
}

const yes = (d: AddDeviceDraft) => d.kind === 'staff';

export function AddDeviceDialog({
  session,
  onClose,
  setup = false,
  deviceNames = [],
  initial,
}: {
  session: ScanningSession;
  onClose: () => void;
  /** Opened right after Scan passes: the first scanner, named and ready to pair. */
  setup?: boolean;
  /** Names taken in this session: the first scanner name is a free one. */
  deviceNames?: string[];
  /** Staff → Pair a phone: a Personal Handheld for one person. */
  initial?: Partial<AddDeviceDraft>;
}) {
  const [draft, setDraft] = useState<AddDeviceDraft>(() => ({
    ...emptyAddDraft(setup ? freeName(`${session.name} scanner`, deviceNames) : ''),
    ...initial,
  }));
  // A name the dialog picked, not typed: another session's scanner may hold it, so try the next.
  const base = initial?.name ?? `${session.name} scanner`;
  const [auto, setAuto] = useState(setup || initial?.name !== undefined);
  const [made, setMade] = useState<{ id: string; name: string; pairing: Pairing | null }>();
  const [gated, setGated] = useState<unknown>();
  // The step whose plan-gated option was picked: its gate shows and holds Next until Back.
  const [upfront, setUpfront] = useState<AddStepId>();
  const entitled = useEntitled(session.orgId, APPROVALS_KEY);

  const add = useAddSessionDevice(session.id);
  const staff = useSessionStaff(session.orgId);
  const zoneList = useZones(session.orgId);
  const zones = useMemo(
    () => (zoneList.data ?? []).filter((z) => !session.zoneIds || session.zoneIds.includes(z.id)),
    [zoneList.data, session.zoneIds],
  );
  const people = (staff.data?.items ?? []).filter((s) => s.disabledAt === null);
  const set = (patch: Partial<AddDeviceDraft>) => setDraft((d) => ({ ...d, ...patch }));
  async function submit() {
    const tried = [...deviceNames];
    let next = draft.name.trim();
    for (let attempt = 0; ; attempt++) {
      try {
        setMade(await add.mutateAsync(addDeviceBody(draft, next)));
        return;
      } catch (cause) {
        if (auto && attempt < 20 && isApiError(cause) && cause.code === 'SCANNER_NAME_TAKEN') {
          tried.push(next);
          next = freeName(base, tried);
          set({ name: next });
          continue;
        }
        if (gatedFeature(cause)) {
          setGated(cause);
          return;
        }
        throw cause;
      }
    }
  }
  const staffKind = yes(draft);
  const w = useWizard<AddStepId>({
    open: true,
    steps: ADD_STEPS.map((s) => ({
      ...s,
      skip: (setup && s.id === 'kind') || (!staffKind && (s.id === 'signin' || s.id === 'alerts')),
      summary:
        s.id === 'kind'
          ? staffKind
            ? 'Staff device'
            : 'Screen'
          : s.id === 'device'
            ? draft.name.trim() || undefined
            : undefined,
    })),
    errors: gateErrors(addErrors(draft), upfront),
    hints: { device: 'Name the device.', signin: 'Not in your plan.', alerts: 'Not in your plan.' },
    fieldStep: { name: 'device', surface: 'device', personalStaffId: 'signin', alerts: 'alerts' },
    onFinish: submit,
  });
  const gateIf = entitled ? undefined : () => setUpfront(w.id);
  useEffect(() => {
    if (upfront && w.id !== upfront) setUpfront(undefined);
  }, [upfront, w.id]);
  const body = () => {
    if (upfront && upfront === w.id)
      return (
        <div className="grid gap-4">
          <IncludedGate feature={APPROVALS_KEY} orgId={session.orgId} />
          <Button
            variant="ghost"
            className="justify-self-start"
            onClick={() => setUpfront(undefined)}
          >
            Back
          </Button>
        </div>
      );
    switch (w.id) {
      case 'kind':
        return <KindTiles value={draft.kind} onChange={(kind) => set({ kind })} />;
      case 'device':
        return (
          <div className="grid gap-6">
            <FormField label="Device name" required error={w.errors.name}>
              {(p) => (
                <Input
                  {...p}
                  data-autofocus
                  value={draft.name}
                  onChange={(e) => {
                    setAuto(false);
                    set({ name: e.target.value });
                  }}
                  placeholder="Front desk iPad"
                  maxLength={40}
                  autoComplete="off"
                />
              )}
            </FormField>
            {staffKind ? (
              <>
                <SurfacePicker
                  value={draft.layout}
                  onChange={(v) => v !== 'desk' && v !== 'customer' && set({ layout: v })}
                  staffOnly
                />
                <FormField label={SCAN_HELP_COPY.input.label}>
                  {(p) => (
                    <Select
                      {...p}
                      value={draft.input}
                      onValueChange={(v) => set({ input: v as ScanInputPin })}
                      options={(['auto', 'touch', 'keys'] as const).map((value) => ({
                        value,
                        label: SCAN_HELP_COPY.input[value],
                      }))}
                    />
                  )}
                </FormField>
              </>
            ) : (
              <RadioGroup
                legend="Screen"
                value={draft.screen}
                onValueChange={(v) => set({ screen: v as AddDeviceDraft['screen'] })}
                options={[
                  { value: 'customer', label: SCAN_HELP_COPY.kind.customer },
                  { value: 'monitor', label: SCAN_HELP_COPY.kind.monitor },
                ]}
              />
            )}
          </div>
        );
      case 'signin':
        return (
          <SignInFields draft={draft} set={set} staff={people} errors={w.errors} onGated={gateIf} />
        );
      case 'alerts':
        return <AlertFields draft={draft} set={set} zones={zones} onGated={gateIf} />;
      default:
        return <AddReview draft={draft} people={people} zones={zones} onEdit={w.go} />;
    }
  };
  return (
    <WizardDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={setup ? 'Pair a scanner' : 'Add device'}
      wizard={w}
      dirty={!made && !!draft.name && !setup}
      finishLabel="Create pairing code"
      busy={add.isPending}
      result={
        made?.pairing
          ? {
              title: `Pair ${made.name}`,
              icon: <QrCode aria-hidden />,
              body: (
                <PairingFace
                  scanner={{ ...made, mode: session.mode }}
                  pairing={made.pairing}
                  onClose={onClose}
                />
              ),
            }
          : gated
            ? {
                title: 'Not included',
                icon: <ShieldCheck aria-hidden />,
                body: <QueryFailed error={gated} subject="device" />,
              }
            : undefined
      }
    >
      {body()}
    </WizardDialog>
  );
}

function AddReview({
  draft,
  people,
  zones,
  onEdit,
}: {
  draft: AddDeviceDraft;
  people: readonly { id: string; name: string }[];
  zones: readonly { id: string; name: string }[];
  onEdit: (id: AddStepId) => void;
}) {
  const staff = draft.kind === 'staff';
  const person = people.find((p) => p.id === draft.personalStaffId)?.name;
  return (
    <WizardReview<AddStepId>
      onEdit={onEdit}
      sections={[
        {
          id: 'kind',
          title: 'Kind',
          items: [{ label: 'Type', value: staff ? 'Staff device' : 'Screen' }],
        },
        {
          id: 'device',
          title: 'Device',
          items: [
            { label: 'Name', value: draft.name.trim() },
            {
              label: staff ? 'Layout' : 'Screen',
              value: staff
                ? SCAN_HELP_COPY.layout[draft.layout]
                : SCAN_HELP_COPY.kind[draft.screen],
            },
          ],
        },
        ...(staff
          ? [
              {
                id: 'signin' as const,
                title: 'Sign-in',
                items: [
                  {
                    label: 'Owner',
                    value:
                      draft.ownership === 'personal'
                        ? `Personal · ${person ?? ''}`
                        : SCAN_HELP_COPY.ownership.shared,
                  },
                  { label: 'Who can sign in', value: SCAN_HELP_COPY.ceiling[draft.ceiling] },
                ],
              },
              {
                id: 'alerts' as const,
                title: 'Alerts',
                items: [
                  {
                    label: 'Rings',
                    value:
                      draft.alerts === 'default' ? 'Default' : SCAN_HELP_COPY.alerts[draft.alerts],
                  },
                  {
                    label: 'Coverage',
                    value: draft.coverage
                      ? zones
                          .filter((z) => draft.coverage?.includes(z.id))
                          .map((z) => z.name)
                          .join(', ') || 'None'
                      : 'All zones',
                  },
                ],
              },
            ]
          : []),
      ]}
    />
  );
}
