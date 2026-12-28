import { useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { PHONE, useMediaQuery } from '../lib/media.ts';
import { getMode } from '../lib/mode.ts';
import type { ScanApi } from './api/scan-api.ts';
import { ScanAppView } from './app.tsx';
import { CallManagerHost, useHandheldManager } from './help/call-manager-host.tsx';
import { useHoldHelp } from './help/use-hold-help.ts';
import { LoopActions } from './loop-actions.tsx';
import { LoopBuddy } from './loop-buddy.tsx';
import { capsuleOf } from './loop-capsule.ts';
import { loopCard } from './loop-card.tsx';
import { LoopChips } from './loop-chips.tsx';
import { useEscapeKey, useLoopFlags, useOverlayReset, useSessionRefetch } from './loop-flags.ts';
import { useLoopLayers } from './loop-layers.ts';
import { LoopMenu } from './loop-menu.tsx';
import { LoopOverlays } from './loop-overlays.tsx';
import { loopScreen, tintDismisses } from './loop-screen.tsx';
import { stripActions } from './loop-strip.ts';
import { canReviewParty } from './machine/party-input.ts';
import type { ScanOutcome } from './machine/types.ts';
import { useScanMachine } from './machine/use-scan-machine.ts';
import { useHub } from './operator/floor/use-hub.ts';
import { LazyOperatorPanel, LazyOperatorWorkspace } from './operator/lazy-operator-panel.tsx';
import type { ScanRuntime } from './platform/runtime.ts';
import { scanBrandLogoUrl } from './platform/scan-branding.tsx';
import { sessionKey } from './platform/session-key.ts';
import { useScanThermal } from './platform/use-scan-thermal.ts';
import { useVerdictHaptic } from './platform/use-verdict-haptic.ts';
import { canPractise } from './practice/live-guard.ts';
import { DeskPracticeProvider } from './practice-ui/desk-signal.tsx';
import { VisitHost } from './profile/visit-host.tsx';
import { deskOf, resultOf, useApprovedBy, verdictKeyOf } from './result/desk.ts';
import type { PassInspection } from './result/pass-inspector.tsx';
import { OfferHost } from './result/success-offers.tsx';
import { useHoldBadge } from './result/use-hold-badge.ts';
import { useLoopTags } from './tag-job/use-loop-tags.ts';
import { CameraLayer } from './ui/camera-layer.tsx';
import { TestChip } from './ui/chips.tsx';
import type { Announcement } from './ui/live-announcer.tsx';
import { LoopBarExtras } from './ui/loop-bar-extras.tsx';
import { modeLabel } from './ui/mode-label.ts';
import { usePartyDock } from './ui/party-dock.tsx';
import type { CameraChoice } from './ui/scan-menu.tsx';
import type { ScanPanel } from './ui/scan-overlays.tsx';
import { setSessionZone } from './ui/session-time.ts';
import { dockStrip, stripOf } from './ui/strip-of.ts';
import { useAccessUi } from './ui/use-access-ui.tsx';
import { BarControlsHost, useBarState } from './ui/use-bar-controls.tsx';
import { useLoopNotices } from './ui/use-notices.tsx';
import { useOfflineSince } from './ui/use-offline-since.ts';
import { useLookUi } from './use-look-ui.tsx';
import './buddy/beats.css';

export function ScanLoop({
  runtime,
  session,
  api,
  videoRef,
  announcement,
  refetch,
  leave,
}: {
  runtime: ScanRuntime;
  session: ScanSession;
  api: ScanApi;
  videoRef: { current: HTMLVideoElement | null };
  announcement: Announcement | null;
  refetch: () => Promise<void>;
  leave: () => void;
}) {
  const machine = useScanMachine();
  const { state: s, view, dispatch, now } = machine;
  const phone = useMediaQuery(PHONE);
  setSessionZone(session.scanner?.timeZone ?? session.event?.timeZone);
  const [sheet, setSheet] = useState(false);
  const [panel, setPanel] = useState<ScanPanel>(null);
  const [pass, setPass] = useState<PassInspection | null>(null);
  const [cameraError, setCameraError] = useState('');
  const [shiftStart, setShiftStart] = useState(Date.now);
  const offlineSince = useOfflineSince(s.online);
  const showPanel = (value: typeof panel) => {
    setPanel(value);
    dispatch({
      type: 'overlay',
      open: value === 'tips' ? 'settings' : value === 'end' || value === 'queue' ? 'shift' : value,
    });
  };
  useEscapeKey(s, dispatch);
  const [cameraChoice, setCameraChoice] = useState<CameraChoice>('back');
  useOverlayReset(s.overlay, [setSheet, setPanel, setPass]);
  const l = s.loop;
  const scanner = session.scanner;
  const branding = session.branding ?? null;
  const logoUrl = scanBrandLogoUrl(branding, session);
  const counts = s.counts ?? session.counts;
  const flags = useLoopFlags(runtime, session, s, phone);
  const { layout, duoLayout, operator, operatorPane, handheld } = flags;
  const { auto, workspace, readerUsable } = flags;
  const last = s.recent[0];
  const approving = handheld && l.s === 'applying' ? (l.retry ?? null) : null;
  const result: ScanOutcome | null = resultOf(l, counts) ?? approving;
  const verdictKey = verdictKeyOf(l);
  const hub = useHub(s.online && s.started);
  const { asking, help } = useHoldHelp(s, session, api, dispatch, hub);
  const handheldOnline = handheld && !workspace && s.online && s.started;
  const manager = useHandheldManager(help, session, handheldOnline, runtime.visit);
  const canApprove = handheldOnline && !!session.staff && session.badges === true;
  const badge = useHoldBadge(s, session, api, runtime.claims, dispatch);
  const zone = scanner?.timeZone ?? session.event?.timeZone;
  const held = deskOf(l, session, dispatch, asking, badge, zone);
  const { desk, approvedBy } = useApprovedBy(
    l,
    held,
    canPractise(session.scanner?.mode ?? getMode()),
  );
  useVerdictHaptic(l.s === 'verdict' ? l.outcome : null);
  useSessionRefetch(session, s, refetch);
  const open = (next: boolean) => {
    if (next && operatorPane) {
      document.querySelector<HTMLInputElement>('[data-operator-search]')?.focus();
      return;
    }
    dispatch({ type: 'overlay', open: next ? 'lookup' : null });
    setSheet(next);
  };
  const access = useAccessUi({
    ...{ runtime, session, api, counts, dispatch, handheld, hosts: !workspace },
    ...{ online: s.online, overlay: s.overlay, scopeDirection: s.scope.direction },
  });
  const lk = useLookUi({ s, dispatch, runtime, api, session, result, search: () => open(true) });
  const thermal = useScanThermal(runtime, dispatch, open);
  const { tags, keyJob, tagCard } = useLoopTags(
    { runtime, session, api, state: s, result, open, dispatch },
    hub,
    l.s === 'checking' || l.s === 'applying',
    result,
  );
  const bar = useBarState({ runtime, session, badge, camera: s.camera, reader: tags.reader });
  const { practice, acc } = useLoopLayers({
    ...{ api, session, s, runtime, workspace },
    ...{ handheld, phone, result, verdictKey: verdictKey ?? l.s },
  });
  const lastUndo = last?.scanId && last.undoable && (last.outcome.undoUntil ?? 0) > now;
  const menu = (
    <LoopMenu
      {...{ s, session, api, runtime, tags, dispatch, refetch, leave, operator, duoLayout }}
      {...{ readerUsable, cameraChoice, setCameraChoice, setCameraError, showPanel }}
      onAccepted={acc.entry?.open}
      practice={practice.menuItem}
    />
  );
  const cardNode = loopCard({
    m: machine,
    ...{ session, api, runtime, result, handheld, desk, approvedBy, leave },
    tagCard,
    lookCard: lk.card,
    setPass,
  });
  const notices = useLoopNotices(session, s, tags.tint ?? view.tint, tags.card, dispatch);
  const testChip = <TestChip mode={scanner?.mode ?? getMode()} />;
  const chipsNode = (
    <LoopChips
      {...{ s, now }}
      checking={l.s === 'checking'}
      staff={session.staff}
      after={practice.chip}
    >
      {access.chips}
      {tags.chip}
      {notices.chip}
    </LoopChips>
  );
  const on = stripActions({
    last,
    tag: tags,
    ...{ dispatch, setPass, runtime, setShiftStart, showPanel },
  });
  const { openRecent, undo } = on;
  const screen = loopScreen(session, s.started || auto);
  const screenOf =
    screen.s === 'start' ? { ...screen, extra: practice.startExtra, ...acc.start } : screen;
  const partyDock = usePartyDock(
    tags.dock == null &&
      scanner?.mode === 'test' &&
      access.direction?.value !== 'out' &&
      session.event?.unitAdmission &&
      handheld &&
      s.online &&
      session.staff &&
      ['manager', 'desk'].includes(session.staff.role) &&
      canReviewParty(l)
      ? {
          scope: sessionKey(session),
          configRev: session.counts.configRev,
          onCounts: (counts) => dispatch({ type: 'counts', counts }),
          api,
          runtime,
          input: l.input,
          tagCheck: l.partyTagCheck,
          done: () => dispatch({ type: 'dismiss' }),
        }
      : null,
  );
  const appView = (
    <ScanAppView
      branding={branding}
      surface={duoLayout ? 'duo' : operator ? 'operator' : 'phone'}
      layout={layout}
      sidebar={
        operatorPane ? <LazyOperatorPanel api={api} runtime={runtime} session={session} /> : null
      }
      screen={screenOf}
      capsule={capsuleOf({
        ...{ session, logoUrl, menu, s, auto },
        direction: handheld ? access.direction : null,
        keying: keyJob.keying,
        compact: keyJob.handle.state.job?.compact === true,
        chips: (
          <>
            {testChip}
            {chipsNode}
          </>
        ),
        onTitle: () => showPanel('shift'),
      })}
      camera={
        operator && !duoLayout ? null : (
          <>
            <CameraLayer
              videoRef={videoRef}
              status={s.camera}
              checking={l.s === 'checking' || l.s === 'applying'}
              result={Boolean(result) || l.s === 'paused' || Boolean(s.block) || tags.dim}
              stage={{
                controls: bar.controls,
                nfcOn: bar.nfcOn,
                recent: stripOf(last, false, now),
                onAction: bar.onCamera,
                desk: operator,
              }}
              out={handheld && access.direction?.value === 'out'}
            />
            {lk.stage}
          </>
        )
      }
      modeToggle={lk.modeToggle}
      card={cardNode}
      tint={tags.tint ?? view.tint}
      tintKey={verdictKey}
      look={{ sun: s.prefs.sunlight, leftHand: s.prefs.leftHand }}
      thermal={thermal}
      {...(tintDismisses(handheld, result, Boolean(s.overlay || tagCard))
        ? { onRetract: () => dispatch({ type: 'dismiss' }) }
        : {})}
      buddy={<LoopBuddy view={view} asking={asking} tags={tags} />}
      actions={
        <LoopActions
          coach={practice.coach}
          tagRow={tags.dock ?? partyDock}
          look={lk.actions}
          onNote={lk.onVerdictNote}
          outcome={result}
          handheld={handheld}
          direction={access.direction}
          approval={handheld ? desk : undefined}
          approving={approving !== null}
          tags={tags}
          onUndo={lastUndo ? undo : undefined}
          onRecent={openRecent}
        />
      }
      controls={<BarControlsHost bar={bar} onType={() => open(true)} />}
      extras={
        <LoopBarExtras
          runtime={runtime}
          onError={setCameraError}
          inside={access.inside}
          handheld={handheld}
          direction={access.direction}
          accepted={acc.button}
        />
      }
      callManager={manager ? <CallManagerHost handle={manager} /> : null}
      strip={
        tags.strip ??
        dockStrip(s, last, Boolean(lastUndo), now, handheld ? { since: offlineSince } : undefined)
      }
      announcement={announcement}
      on={on}
    />
  );
  return (
    <DeskPracticeProvider practice={practice}>
      <OfferHost state={s} session={session} dispatch={dispatch}>
        {workspace ? (
          <LazyOperatorWorkspace
            {...{ api, runtime, session, branding, logoUrl, menu, counts, announcement }}
            modeLabel={modeLabel(session)}
            chips={chipsNode}
            testing={testChip}
            scanCard={result && s.card && !s.block && !tagCard ? null : cardNode}
            dock={tags.dock}
            videoRef={videoRef}
            onTitle={() => showPanel('shift')}
          />
        ) : (
          appView
        )}
      </OfferHost>
      {runtime.visit ? <VisitHost visit={runtime.visit} {...{ api, manager, canApprove }} /> : null}
      {access.layer}
      {practice.layer}
      {acc.layer}
      {tags.layer}
      {notices.layer}
      {lk.layer}
      <LoopOverlays
        {...{ session, look: lk.look, tags, sheet, panel, pass, api, runtime, open, showPanel }}
        {...{ shiftStart, cameraError, setPass, dispatch, setCameraError }}
      />
    </DeskPracticeProvider>
  );
}
