import { QrCode, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { admitsOf, admitsWire } from '@/shared/contracts/scanners.ts';
import type { ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { IncludedGate } from '@/web/ui/included-gate.tsx';
import { QueryFailed, useWizard, WizardDialog } from '@/web/ui/index.ts';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { type Pairing, PairingFace } from '../pairing-face.tsx';
import { useEntitled } from '../plan-gate.ts';
import { useEligibleTemplates } from '../scanner-api.ts';
import { useUpdateSession } from './api.ts';
import { useAddKiosk, useKioskAgreements, useKioskPresets } from './kiosk-api.ts';
import {
  applyPreset,
  emptyKioskDraft,
  KIOSK_STEPS,
  type KioskDraft,
  type KioskStepId,
  kioskErrors,
  kioskSettings,
  nonEmpty,
  type PresetChoice,
} from './kiosk-draft.ts';
import { KioskReview } from './kiosk-review.tsx';
import { CheckinStep, DoorStep, PresetStep } from './kiosk-steps-a.tsx';
import { ScreenStep, StaffStep, WalkinStep } from './kiosk-steps-b.tsx';
import { hoursSummary } from './session-hours.ts';

const KIOSK = 'scanning.selfCheckIn';
const WALKIN = 'scanning.kioskWalkIn';

/** Adds a kiosk to a session: preset, door, ways in, walk-in, screen, staff, review, then the pairing code. */
export function KioskWizard({
  session,
  onClose,
  deviceNames,
}: {
  session: ScanningSession;
  onClose: () => void;
  deviceNames: string[];
}) {
  const [draft, setDraft] = useState<KioskDraft>(() =>
    emptyKioskDraft(`${session.name} kiosk`.slice(0, 80)),
  );
  const [made, setMade] = useState<{ id: string; name: string; pairing: Pairing | null }>();
  const [gated, setGated] = useState<unknown>();
  const kioskOk = useEntitled(session.orgId, KIOSK);
  const walkInOk = useEntitled(session.orgId, WALKIN);
  const presets = useKioskPresets();
  const templates = useEligibleTemplates(session.orgId, true);
  const agreements = useKioskAgreements('agreement', true);
  const waivers = useKioskAgreements('waiver', true);
  const add = useAddKiosk(session.id);
  const update = useUpdateSession(session.id);
  const set = (patch: Partial<KioskDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const pick = (choice: PresetChoice) =>
    setDraft((d) =>
      applyPreset(
        d,
        choice,
        presets.data?.items.find((p) => p.id === choice),
        walkInOk,
      ),
    );

  async function submit() {
    // The walk-in pass must be one the session accepts (K-D17): add it first.
    if (draft.entries.walkIn && session.accepts) {
      const have = admitsOf(session.accepts);
      if (!have.templateIds.includes(draft.templateId))
        await update.mutateAsync({
          accepts: admitsWire({ ...have, templateIds: [...have.templateIds, draft.templateId] }),
        });
    }
    try {
      setMade(
        await add.mutateAsync({
          deviceRole: 'kiosk',
          name: draft.name.trim(),
          kiosk: kioskSettings(draft),
        }),
      );
    } catch (cause) {
      if (gatedFeature(cause)) {
        setGated(cause);
        return;
      }
      throw cause;
    }
  }

  const walkOn = draft.entries.walkIn;
  const w = useWizard<KioskStepId>({
    open: true,
    steps: KIOSK_STEPS.map((s) => ({
      ...s,
      skip: s.id === 'walkin' && !walkOn,
      summary: s.id === 'door' ? draft.name.trim() || undefined : undefined,
    })),
    errors: nonEmpty({
      ...kioskErrors(draft, presets.isSuccess),
      ...(walkOn && !walkInOk ? { walkin: { wait: 'Not in your plan.' } } : {}),
    } as ReturnType<typeof kioskErrors>),
    hints: { preset: 'Choose a preset.' },
    fieldStep: {
      name: 'door',
      hours: 'door',
      entries: 'checkin',
      findMeKinds: 'checkin',
      templateId: 'walkin',
      fields: 'walkin',
      unstaffedText: 'screen',
      staffedHours: 'screen',
    },
    onFinish: submit,
  });

  if (!kioskOk)
    return (
      <WizardDialog
        open
        onOpenChange={(open) => !open && onClose()}
        title="New kiosk"
        wizard={w}
        finishLabel="Create pairing code"
        result={{
          title: 'Not included',
          icon: <ShieldCheck aria-hidden />,
          body: <IncludedGate feature={KIOSK} orgId={session.orgId} />,
        }}
      >
        {null}
      </WizardDialog>
    );

  const body = () => {
    switch (w.id) {
      case 'preset':
        return (
          <PresetStep
            draft={draft}
            presets={presets.data?.items}
            failed={presets.error}
            onPick={pick}
          />
        );
      case 'door':
        return (
          <DoorStep
            draft={draft}
            set={set}
            errors={w.errors}
            timeZone={session.timeZone}
            hoursLabel={hoursSummary(session.hours)}
          />
        );
      case 'checkin':
        return <CheckinStep draft={draft} set={set} errors={w.errors} />;
      case 'walkin':
        return walkInOk ? (
          <WalkinStep draft={draft} set={set} errors={w.errors} orgId={session.orgId} />
        ) : (
          <IncludedGate feature={WALKIN} orgId={session.orgId} />
        );
      case 'screen':
        return <ScreenStep draft={draft} set={set} errors={w.errors} timeZone={session.timeZone} />;
      case 'staff':
        return <StaffStep draft={draft} set={set} />;
      default: {
        const forms = [...(agreements.data ?? []), ...(waivers.data ?? [])];
        return (
          <KioskReview
            draft={draft}
            presetLabel={
              draft.preset === 'custom'
                ? 'Custom'
                : (presets.data?.items.find((p) => p.id === draft.preset)?.label ?? '')
            }
            templateName={
              templates.data?.pages
                .flatMap((p) => p.items)
                .find((t) => t.templateId === draft.templateId)?.name
            }
            agreementNames={forms
              .filter((a) => draft.agreementIds.includes(a.id))
              .map((a) => a.title)}
            timeZone={session.timeZone}
            onEdit={w.go}
          />
        );
      }
    }
  };
  void deviceNames;
  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New kiosk"
      wizard={w}
      dirty={!made}
      finishLabel="Create pairing code"
      busy={add.isPending || update.isPending}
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
                body: <QueryFailed error={gated} subject="kiosk" />,
              }
            : undefined
      }
    >
      {body()}
    </WizardDialog>
  );
}
