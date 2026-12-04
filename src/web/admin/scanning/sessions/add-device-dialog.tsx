import { CheckCircle2, QrCode, ShieldCheck, Smartphone } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { firstPlan } from '@/web/ui/included-gate.tsx';
import { QueryFailed, useWizard, WizardDialog } from '@/web/ui/index.ts';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { useOrgPlan } from '../../plan/queries.ts';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { type PairedDevice, type Pairing, PairingFace } from '../pairing-face.tsx';
import { APPROVALS_KEY, useEntitled } from '../plan-gate.ts';
import { useZones } from '../zones/zones-api.ts';
import {
  ADD_STEPS,
  type AddDeviceDraft,
  type AddStepId,
  addDeviceBody,
  addErrors,
  addSummaries,
  emptyAddDraft,
  tileOf,
  withTile,
} from './add-device-draft.ts';
import { KindStep } from './add-device-kind.tsx';
import { freeName } from './add-device-name.ts';
import { AddReview } from './add-device-review.tsx';
import { AlertsStep, DeviceStep, type Gate, SignInStep } from './add-device-steps.tsx';
import { useAddSessionDevice } from './api.ts';
import { KioskWizard } from './kiosk-wizard.tsx';
import { useSessionStaff } from './session-live.ts';

export { freeName };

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
  const [paired, setPaired] = useState<PairedDevice>();
  const [gated, setGated] = useState<unknown>();
  const [kiosk, setKiosk] = useState(false);
  const entitled = useEntitled(session.orgId, APPROVALS_KEY);
  const plan = firstPlan(APPROVALS_KEY);
  const gate: Gate | undefined =
    !entitled && plan
      ? { plan, href: `/admin/o/${session.orgId}/plan`, canManage: false }
      : undefined;

  const add = useAddSessionDevice(session.id);
  const staff = useSessionStaff(session.orgId);
  const zoneList = useZones(session.orgId);
  const zone = useOrgTimeZone(session.orgId);
  const orgPlan = useOrgPlan(session.orgId);
  const zones = useMemo(
    () => (zoneList.data ?? []).filter((z) => !session.zoneIds || session.zoneIds.includes(z.id)),
    [zoneList.data, session.zoneIds],
  );
  const people = (staff.data?.items ?? []).filter((s) => s.disabledAt === null);
  const meter = orgPlan.data?.limits.find((l) => l.key === 'scanning.devices');
  const limit =
    meter && typeof meter.limit === 'number' && typeof meter.used === 'number'
      ? { used: meter.used, limit: meter.limit, plan }
      : undefined;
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
  const staffKind = draft.kind === 'staff';
  const summaries = addSummaries(draft);
  const w = useWizard<AddStepId>({
    open: true,
    steps: ADD_STEPS.map((s) => ({
      ...s,
      skip: (setup && s.id === 'kind') || (!staffKind && (s.id === 'signin' || s.id === 'alerts')),
      summary: summaries[s.id],
    })),
    errors: addErrors(draft),
    fieldStep: { name: 'device', surface: 'device', personalStaffId: 'signin', alerts: 'alerts' },
    onFinish: submit,
  });
  const body = () => {
    switch (w.id) {
      case 'kind':
        return (
          <KindStep
            value={tileOf(draft)}
            onChange={(tile) => set(withTile(tile))}
            onKiosk={() => setKiosk(true)}
            limit={limit}
          />
        );
      case 'device':
        return (
          <DeviceStep
            draft={draft}
            set={set}
            error={w.errors.name}
            onTyped={() => setAuto(false)}
          />
        );
      case 'signin':
        return <SignInStep draft={draft} set={set} staff={people} errors={w.errors} gate={gate} />;
      case 'alerts':
        return <AlertsStep draft={draft} set={set} zones={zones} gate={gate} />;
      default:
        return <AddReview draft={draft} people={people} zones={zones} onEdit={w.go} />;
    }
  };
  if (kiosk) return <KioskWizard session={session} onClose={onClose} deviceNames={deviceNames} />;

  const result = made?.pairing
    ? paired
      ? {
          title: `${made.name} is paired`,
          icon: <CheckCircle2 aria-hidden />,
          kind: 'done' as const,
          line: paired.label,
          next: staffKind
            ? [
                { icon: Smartphone, title: 'Staff sign in', line: 'They use their PIN or badge.' },
                { icon: QrCode, title: 'It scans', line: 'Verdicts show on the device.' },
              ]
            : [{ icon: QrCode, title: 'It shows', line: 'The screen follows the door.' }],
          onDone: onClose,
        }
      : {
          title: `Pair ${made.name}`,
          icon: <QrCode aria-hidden />,
          kind: 'reveal' as const,
          doneLabel: 'Done',
          onDone: onClose,
          body: (
            <PairingFace
              embedded
              scanner={{ ...made, mode: session.mode }}
              pairing={made.pairing}
              zone={zone}
              onPaired={setPaired}
              onClose={onClose}
            />
          ),
        }
    : gated
      ? {
          title: 'Not included',
          icon: <ShieldCheck aria-hidden />,
          kind: 'notice' as const,
          body: <QueryFailed error={gated} subject="device" />,
        }
      : undefined;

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
      result={result}
    >
      {body()}
    </WizardDialog>
  );
}
