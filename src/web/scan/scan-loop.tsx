import { lazy, Suspense, useState } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { SCAN_COPY } from '../../shared/copy/scan.ts';
import { PHONE, useMediaQuery } from '../lib/media.ts';
import { getMode } from '../lib/mode.ts';
import { Buddy } from '../ui/art/buddy.tsx';
import type { ScanApi } from './api/scan-api.ts';
import { ScanAppView } from './app.tsx';
import { useTagUi } from './assign/use-tag-ui.tsx';
import { feelOf } from './help/requester.ts';
import { useHoldHelp } from './help/use-hold-help.ts';
import { loopCard } from './loop-card.tsx';
import { useEscapeKey, useLoopFlags, useOverlayReset, useSessionRefetch } from './loop-flags.ts';
import { useLoopLayers } from './loop-layers.ts';
import { LoopMenu } from './loop-menu.tsx';
import { capsuleStateOf, loopScreen, tagExtraActions, tintDismisses } from './loop-screen.tsx';
import { nextChecking } from './machine/derive.ts';
import type { ScanOutcome } from './machine/types.ts';
import { useScanMachine } from './machine/use-scan-machine.ts';
import { LazyOperatorPanel } from './operator/lazy-operator-panel.tsx';
import type { ScanRuntime } from './platform/runtime.ts';
import { scanBrandLogoUrl } from './platform/scan-branding.tsx';
import { useVerdictHaptic } from './platform/use-verdict-haptic.ts';
import { canPractise } from './practice/live-guard.ts';
import { DeskPracticeProvider } from './practice-ui/desk-signal.tsx';
import { deskOf, resultOf, useApprovedBy } from './result/desk.ts';
import type { PassInspection } from './result/pass-inspector.tsx';
import { useHoldBadge } from './result/use-hold-badge.ts';
import { CameraLayer } from './ui/camera-layer.tsx';
import { CheckingHandoff } from './ui/checking/checking-handoff.tsx';
import { NextChip, SyncChip, syncChipOf, TestChip } from './ui/chips.tsx';
import { DoorDock } from './ui/door-dock.tsx';
import type { Announcement } from './ui/live-announcer.tsx';
import { modeLabel } from './ui/mode-label.ts';
import type { CameraChoice } from './ui/scan-menu.tsx';
import { ScanOverlays, type ScanPanel } from './ui/scan-overlays.tsx';
import { setSessionZone } from './ui/session-time.ts';
import { StepUpPill } from './ui/step-up-pill.tsx';
import { dockStrip, stripOf } from './ui/strip-of.ts';
import { useAccessUi } from './ui/use-access-ui.tsx';
import { BarControlsHost, useBarState } from './ui/use-bar-controls.tsx';
import { useOfflineSince } from './ui/use-offline-since.ts';
import './buddy/beats.css';

const OperatorWorkspace = lazy(() =>
  import('./operator/workspace/workspace.tsx').then((m) => ({ default: m.OperatorWorkspace })),
);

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
  const sync = syncChipOf(s, now);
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
  const asking = useHoldHelp(s, session, api, dispatch);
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
    runtime,
    session,
    api,
    counts,
    online: s.online,
    overlay: s.overlay,
    dispatch,
    handheld,
    scopeDirection: s.scope.direction,
    hosts: !workspace,
  });
  const tags = useTagUi({ runtime, session, api, state: s, result, open, dispatch });
  const bar = useBarState({ runtime, session, badge, camera: s.camera, reader: tags.reader });
  const { practice, acc } = useLoopLayers({
    ...{ api, session, s, runtime, workspace },
    ...{ handheld, phone, result, verdictKey: l.s === 'verdict' ? l.since : l.s },
  });
  const lastUndo = last?.scanId && last.undoable && (last.outcome.undoUntil ?? 0) > now;
  const menu = (
    <LoopMenu
      {...{
        s,
        session,
        api,
        runtime,
        tags,
        dispatch,
        refetch,
        leave,
        operator,
        duoLayout,
      }}
      {...{ readerUsable, cameraChoice, setCameraChoice, setCameraError, showPanel }}
      onAccepted={acc.entry?.open}
      practice={practice.menuItem}
    />
  );
  const cardNode = loopCard({
    m: machine,
    ...{ session, api, runtime, result, handheld, desk, approvedBy, leave },
    tagCard: tags.card,
    setPass,
  });
  const testChip = <TestChip mode={scanner?.mode ?? getMode()} />;
  const chipsNode = (
    <>
      <CheckingHandoff active={l.s === 'checking'} />
      {nextChecking(s) ? <NextChip /> : null}
      {sync ? <SyncChip state={sync} /> : null}
      {access.chips}
      {tags.chip}
      <StepUpPill staff={session.staff} />
      {practice.chip}
    </>
  );
  const screen = loopScreen(session, s.started || auto);
  const screenOf =
    screen.s === 'start' ? { ...screen, extra: practice.startExtra, ...acc.start } : screen;
  const appView = (
    <ScanAppView
      branding={branding}
      surface={duoLayout ? 'duo' : operator ? 'operator' : 'phone'}
      layout={layout}
      sidebar={
        operatorPane ? <LazyOperatorPanel api={api} runtime={runtime} session={session} /> : null
      }
      screen={screenOf}
      capsule={{
        logoUrl,
        orgName: scanner?.orgName ?? session.admin?.orgs[0]?.name ?? '',
        name: scanner?.name ?? 'Scan as admin',
        staff: session.staff?.name,
        mode: modeLabel(session),
        ...(handheld && access.direction && !access.direction.onCycle
          ? { direction: SCAN_COPY.direction[access.direction.value] }
          : {}),
        state: capsuleStateOf(s.online, l.s, s.started || auto),
        menu,
        onTitle: () => showPanel('shift'),
        chips: (
          <>
            {testChip}
            {chipsNode}
          </>
        ),
      }}
      camera={
        operator && !duoLayout ? null : (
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
        )
      }
      card={cardNode}
      tint={tags.tint ?? view.tint}
      tintKey={result?.requestId}
      look={{ sun: s.prefs.sunlight, leftHand: s.prefs.leftHand }}
      {...(tintDismisses(handheld, result, Boolean(s.overlay || tags.card))
        ? { onRetract: () => dispatch({ type: 'dismiss' }) }
        : {})}
      buddy={
        <Buddy
          key={view.buddy.key}
          scene="scan"
          size="xl-scan"
          mood={
            (asking && feelOf(asking.stage)) ||
            (view.buddy.mood === 'neutral' ? 'flat' : view.buddy.mood)
          }
          pose={tags.pose ?? view.buddy.pose}
          {...(tags.prop ? { prop: tags.prop } : {})}
          beat={view.buddy.beat ?? undefined}
          card={view.buddy.card}
          immediate
        />
      }
      dockRow={
        <>
          {practice.coach}
          {tags.dock ?? (
            <DoorDock
              outcome={result}
              runtime={runtime}
              open={open}
              onError={setCameraError}
              inside={access.inside}
              tags={tags}
              approval={handheld ? desk : undefined}
              approving={approving !== null}
              handheld={handheld}
              direction={access.direction}
              accepted={acc.button}
            />
          )}
        </>
      }
      controls={<BarControlsHost bar={bar} onType={() => open(true)} />}
      strip={
        tags.strip ??
        dockStrip(s, last, Boolean(lastUndo), now, handheld ? { since: offlineSince } : undefined)
      }
      announcement={announcement}
      on={{
        start: () => {
          setShiftStart(Date.now());
          runtime.start();
        },
        openRecent: () => {
          const o = last?.outcome ?? null;
          setPass({ outcome: o, card: o?.card ?? null, tab: o ? 'pass' : 'recent' });
          dispatch({ type: 'overlay', open: 'recent' });
        },
        viewQueue: () => showPanel('queue'),
        undo: () => {
          if (tags.strip && tags.onUndo) tags.onUndo();
          else if (last?.scanId) dispatch({ type: 'undo', scanId: last.scanId });
        },
      }}
    />
  );
  return (
    <DeskPracticeProvider practice={practice}>
      {workspace ? (
        <Suspense fallback={null}>
          <OperatorWorkspace
            {...{ api, runtime, session, branding, logoUrl, menu, counts, announcement }}
            modeLabel={modeLabel(session)}
            chips={chipsNode}
            testing={testChip}
            scanCard={result && s.card && !s.block && !tags.card ? null : cardNode}
            dock={tags.dock}
            videoRef={videoRef}
            onTitle={() => showPanel('shift')}
          />
        </Suspense>
      ) : (
        appView
      )}
      {access.layer}
      {practice.layer}
      {acc.layer}
      {tags.layer}
      <ScanOverlays
        allowPeople={scanner?.settings.lookup ?? true}
        onPass={tags.lookupPass}
        sessionTotals={session.staff?.role === 'manager' && Boolean(session.workspace)}
        orgId={session.principal === 'admin' ? session.admin?.orgs[0]?.id : undefined}
        timeZone={session.event?.timeZone}
        where={scanner?.name ?? ''}
        extraActions={tagExtraActions(tags.addTag)}
        eventNote={session.event?.note}
        reentry={session.event?.reentry ?? false}
        {...{ sheet, panel, pass, api, runtime, open, showPanel }}
        closePass={() => {
          setPass(null);
          dispatch({ type: 'overlay', open: null });
        }}
        shiftStart={shiftStart}
        cameraError={cameraError}
        clearError={() => setCameraError('')}
      />
    </DeskPracticeProvider>
  );
}
