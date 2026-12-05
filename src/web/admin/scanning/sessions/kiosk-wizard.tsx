import { useQueryClient } from '@tanstack/react-query';
import { QrCode, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { admitsOf, admitsWire } from '@/shared/contracts/scanners.ts';
import type { ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { errorMessage, isApiError, UserMessageError } from '@/web/lib/errors.ts';
import { Callout, QueryFailed, useWizard, WizardDialog } from '@/web/ui/index.ts';
import { gatedFeature } from '@/web/ui/query-failure.ts';
import { type Pairing, PairingFace } from '../pairing-face.tsx';
import { useEntitled } from '../plan-gate.ts';
import { useEligibleTemplates, useScanEvents } from '../scanner-api.ts';
import { sessionKeys, useUpdateSession } from './api.ts';
import { useAddKiosk, useKioskAgreements, useKioskPresets } from './kiosk-api.ts';
import {
  applyPreset,
  defaultKioskName,
  emptyKioskDraft,
  KIOSK_STEPS,
  type KioskDraft,
  type KioskStepId,
  kioskErrors,
  kioskSettings,
  nonEmpty,
  type PresetChoice,
} from './kiosk-draft.ts';
import { KioskGated } from './kiosk-gated.tsx';
import { KioskReview, waysIn } from './kiosk-review.tsx';
import { CheckinStep, DoorStep, PresetStep, tileOf } from './kiosk-steps-a.tsx';
import { ROLE_LABEL, ScreenStep, StaffStep, WalkinStep } from './kiosk-steps-b.tsx';
import { hoursSentence, hoursSummary } from './session-hours.ts';

/** The server's issue paths (a kiosk settings error is relative to `kiosk`), by the step that fixes them. */
const SERVER_FIELD_STEP: Record<string, KioskStepId> = {
  name: 'door',
  hours: 'door',
  entries: 'checkin',
  findMeKinds: 'checkin',
  walkIn: 'walkin',
  'walkIn.templateId': 'walkin',
  'walkIn.fields': 'walkin',
  'walkIn.agreementIds': 'walkin',
  'walkIn.emailHost': 'walkin',
  'walkIn.handoff': 'walkin',
  'help.unstaffedText': 'screen',
  staffedHours: 'screen',
  'idle.resetS': 'screen',
};
for (const key of Object.keys(SERVER_FIELD_STEP)) {
  if (key !== 'name' && !key.startsWith('kiosk.'))
    SERVER_FIELD_STEP[`kiosk.${key}`] = SERVER_FIELD_STEP[key] as KioskStepId;
}
const KIOSK = 'scanning.selfCheckIn' as const;
const WALKIN = 'scanning.kioskWalkIn' as const;

/** "Pass, Find me +2": the first way in, then the count of the rest. */
function checkinSummary(draft: KioskDraft) {
  const ways = waysIn(draft);
  const [first, ...rest] = ways;
  if (!first) return undefined;
  return rest.length
    ? `${first}, ${rest[0]}${rest.length > 1 ? ` +${rest.length - 1}` : ''}`
    : first;
}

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
    emptyKioskDraft(defaultKioskName(session.name, deviceNames)),
  );
  const [made, setMade] = useState<{ id: string; name: string; pairing: Pairing | null }>();
  const [gated, setGated] = useState<unknown>();
  const kioskOk = useEntitled(session.orgId, KIOSK);
  const walkInOk = useEntitled(session.orgId, WALKIN);
  const presets = useKioskPresets();
  const templates = useEligibleTemplates(session.orgId, true);
  const agreements = useKioskAgreements(session.orgId, 'agreement');
  const waivers = useKioskAgreements(session.orgId, 'waiver');
  const add = useAddKiosk(session.id);
  const update = useUpdateSession(session.id);
  const events = useScanEvents(session.orgId);
  const client = useQueryClient();
  const added = useRef(false);
  const [addedNote, setAddedNote] = useState(false);
  const addsPass = walkInPassToAdd(session, draft, events.data?.items);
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

  // Enter or a double-click on a preset picks it and moves on; the pick lands in the next render.
  const [commitPending, setCommitPending] = useState(false);
  const commit = (choice: PresetChoice) => {
    pick(choice);
    setCommitPending(true);
  };

  async function submit() {
    // The walk-in pass must be one the session accepts (K-D17): add it first, against the revision read.
    if (addsPass && !added.current) {
      try {
        await update.mutateAsync({ accepts: addsPass, revision: session.updatedAt });
        added.current = true;
      } catch (cause) {
        if (isApiError(cause) && cause.code === 'SCANNING_SESSION_CHANGED') {
          await client.invalidateQueries({ queryKey: sessionKeys.all });
          throw new UserMessageError('The session changed. Try again.');
        }
        throw cause;
      }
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
      if (!added.current) throw cause;
      if (isApiError(cause) && Object.keys(cause.fields).length > 0) {
        setAddedNote(true);
        throw cause;
      }
      throw new UserMessageError(
        `The pass was added to the session and the kiosk was not created. ${errorMessage(cause)}`,
      );
    }
  }

  const walkOn = draft.entries.walkIn;
  const preset = presets.data?.items.find((p) => p.id === draft.preset);
  const presetLabel = draft.preset === 'custom' ? 'Blank' : (preset?.label ?? '');
  const summaries: Partial<Record<KioskStepId, string | undefined>> = {
    preset: presetLabel || undefined,
    door: draft.name.trim() || undefined,
    checkin: checkinSummary(draft),
    walkin: walkOn ? 'On' : undefined,
    screen: `${draft.ownStaffed ? 'Own hours' : 'Same hours'} · ${draft.idleReset} s reset`,
    staff: `${ROLE_LABEL[draft.exitRole]} exits · ${ROLE_LABEL[draft.overrideRole]} overrides`,
  };
  const w = useWizard<KioskStepId>({
    open: true,
    steps: KIOSK_STEPS.map((s) => ({
      ...s,
      skip: s.id === 'walkin' && !walkOn,
      ...(s.id === 'walkin' ? { skipSummary: 'Off' } : {}),
      summary: summaries[s.id],
    })),
    errors: nonEmpty({
      ...kioskErrors(draft, presets.isSuccess),
      ...(!kioskOk ? { preset: { wait: 'Not included in your plan.' } } : {}),
      ...(walkOn && !walkInOk ? { walkin: { wait: 'Not included in your plan.' } } : {}),
    } as ReturnType<typeof kioskErrors>),
    hints: { preset: 'Choose a preset.' },
    fieldStep: SERVER_FIELD_STEP,
    onFinish: submit,
  });

  useEffect(() => {
    if (!commitPending) return;
    setCommitPending(false);
    if (w.id === 'preset' && draft.preset) w.next();
  }, [commitPending, draft.preset, w]);

  const body = () => {
    switch (w.id) {
      case 'preset':
        return !kioskOk ? (
          <KioskGated feature={KIOSK} orgId={session.orgId} />
        ) : (
          <PresetStep
            draft={draft}
            presets={presets.data?.items}
            failed={presets.error}
            onPick={pick}
            onCommit={commit}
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
          <KioskGated feature={WALKIN} orgId={session.orgId} />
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
            presetLabel={presetLabel}
            presetLine={preset ? tileOf(preset).line : 'You set every option'}
            templateName={
              templates.data?.pages
                .flatMap((p) => p.items)
                .find((t) => t.templateId === draft.templateId)?.name
            }
            agreementNames={forms
              .filter((a) => draft.agreementIds.includes(a.id))
              .map((a) => a.title)}
            timeZone={session.timeZone}
            addsToSession={addsPass !== null}
            sessionHours={hoursSentence(session.hours) || 'Any time'}
            onEdit={w.go}
          />
        );
      }
    }
  };
  return (
    <WizardDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New kiosk"
      wizard={w}
      dirty={!made}
      finishLabel="Create pairing code"
      busy={add.isPending || update.isPending}
      notice={
        addedNote ? (
          <Callout tone="warning">
            The pass was added to the session and the kiosk was not created.
          </Callout>
        ) : undefined
      }
      result={
        made?.pairing
          ? {
              title: `Pair ${made.name}`,
              icon: <QrCode aria-hidden />,
              kind: 'reveal',
              next: [{ title: 'Guests check in' }, { title: 'Staff get alerts' }],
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
                kind: 'notice',
                body: <QueryFailed error={gated} subject="kiosk" />,
              }
            : undefined
      }
    >
      {/* One body height for every step, scrolling inside it, so the footer never moves; it stops at the viewport. */}
      <div className="-mx-1 px-1 min-[760px]:h-[min(34rem,calc(100dvh-16rem))] min-[760px]:overflow-y-auto">
        {body()}
      </div>
    </WizardDialog>
  );
}

/**
 * The accepts to send when the walk-in pass is not yet admitted, else null: a session that accepts
 * all, lists the template, or has an accepted event that admits it needs no change.
 */
function walkInPassToAdd(
  session: ScanningSession,
  draft: KioskDraft,
  events: readonly { id: string; templateIds: string[] }[] | undefined,
) {
  if (!draft.entries.walkIn || !draft.templateId || !session.accepts) return null;
  const have = admitsOf(session.accepts);
  if (have.templateIds.includes(draft.templateId)) return null;
  if (events?.some((e) => have.eventIds.includes(e.id) && e.templateIds.includes(draft.templateId)))
    return null;
  return admitsWire({ ...have, templateIds: [...have.templateIds, draft.templateId] });
}
