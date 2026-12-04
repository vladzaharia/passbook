/** Badge overrides, step-up and networked approval in the visual gallery (`?visual=1&surface=override&case=`). */
import { useState } from 'react';
import { PHONE, useMediaQuery } from '../lib/media.ts';
import { StepUpTray } from './boot/step-up-tray.tsx';
import type { BadgeStepUp } from './boot/use-badge-step-up.ts';
import { COMING_MS } from './help/coming-ring.tsx';
import { GoingCard, RequestCard } from './help/request-card.tsx';
import type { AskStage } from './help/requester.ts';
import { FIXTURE_NOW } from './machine/fixture-data.test-support.ts';
import { fixtureOutcome } from './machine/fixtures.test-support.ts';
import { ScanPreviewScreen } from './preview-screen.tsx';
import {
  type BadgeOverride,
  type OverrideView,
  overrideRefusal,
} from './result/use-badge-override.ts';
import type { DockApproval } from './ui/approval-dock.tsx';
import { MenuTrigger } from './ui/capsule.tsx';
import { CountChip } from './ui/chips.tsx';
import { StepUpPill } from './ui/step-up-pill.tsx';
import { SCAN_VISUAL_CASES } from './visual-cases.test-support.ts';
import { lookFromUrl } from './visual-handheld.ts';

export const OVERRIDE_CASES = [
  'dock',
  'listen',
  'pin',
  'approved',
  'refused',
  'here',
  'coming',
  'step-pin',
  'step-listen',
  'step-top',
  'request',
  'request-needs',
  'going',
] as const;
export type OverrideCase = (typeof OVERRIDE_CASES)[number];

const noop = () => undefined;
const now = () => FIXTURE_NOW;
const SUMMARY = {
  action: '3 guest entries',
  amount: 3,
  max: 5,
  reason: 'Over the daily limit',
  holder: 'Anna P.',
  device: 'Front door',
};
const VIEW: Partial<Record<OverrideCase, OverrideView>> = {
  listen: 'listen',
  pin: 'pin',
  approved: 'approved',
  refused: 'refused',
};

function fakeBadge(view: OverrideView, at: number): BadgeOverride {
  return {
    view,
    step: view === 'pin' ? 'pin' : 'listening',
    summary: view === 'idle' ? null : SUMMARY,
    until: at + (view === 'pin' ? 60_000 : 120_000),
    ms: view === 'pin' ? 60_000 : 120_000,
    line: view === 'refused' ? overrideRefusal('LEVEL_TOO_LOW') : null,
    shake: 0,
    armed: true,
    approvedAt: view === 'approved' ? FIXTURE_NOW : null,
    open: noop,
    close: noop,
    submitPin: noop,
    done: noop,
  };
}

const askFor = (name: OverrideCase, at: number): AskStage | undefined =>
  name === 'here'
    ? { s: 'none' }
    : name === 'coming'
      ? { s: 'claimed', coming: { name: 'Maya R.', until: at + 18_000 + 291_000 } }
      : undefined;

export function OverrideVisual({ name }: { name: OverrideCase }) {
  const handheld = useMediaQuery(PHONE);
  const [at] = useState(() => Date.now() - 18_000);
  const base = SCAN_VISUAL_CASES[0]?.outcome;
  if (!base) return null;
  const d = base.display;
  const held = fixtureOutcome('heads_up', 'needs_approval', {
    card: base.card,
    template: base.template,
    approvals: true,
    action: { id: 'guests', label: 'Admit 3 guests', kind: 'add' },
    ...(d ? { display: { ...d, screen: 'heads_up' as const } } : {}),
  });
  const ask = askFor(name, at);
  const approval: DockApproval = {
    managers: [],
    code: true,
    approvals: 'managers',
    onApprove: noop,
    timeZone: 'America/Los_Angeles',
    badge: fakeBadge(VIEW[name] ?? 'idle', at),
    ...(ask ? { help: { stage: ask, busy: false, ask: noop, cancel: noop } } : {}),
  };
  const dock = name in VIEW || name === 'dock' || ask;
  const step = name.startsWith('step-');
  const stepUp: BadgeStepUp = {
    view: name === 'step-listen' ? 'listen' : 'pin',
    checking: false,
    line: null,
    shake: 0,
    armed: true,
    open: noop,
    close: noop,
    submitPin: noop,
  };
  return (
    <ScanPreviewScreen
      outcome={dock ? held : null}
      density={handheld ? 'glance' : 'full'}
      clock={FIXTURE_NOW}
      tint={name === 'approved' ? 'green' : dock ? 'amber' : 'none'}
      chips={
        <>
          <CountChip count={312} capacity={500} />
          {name === 'request' ? (
            <StepUpPill
              staff={{
                id: 's1',
                name: 'Maya Reyes',
                role: 'manager',
                assurance: {
                  level: 'medium',
                  via: { factor: 'rolling', pin: 'personal' },
                  stepLevel: 'high',
                },
              }}
            />
          ) : null}
        </>
      }
      look={lookFromUrl()}
      menu={<MenuTrigger />}
      {...(dock ? { approval } : {})}
    >
      {step ? <StepUpTray s={stepUp} needs={name === 'step-top' ? 'top' : 'high'} /> : null}
      {name === 'request' || name === 'request-needs' ? (
        <div className="scan-req-stack">
          <RequestCard
            name="Leo Tran"
            device="Front door"
            action={SUMMARY.action}
            until={FIXTURE_NOW + 104_000}
            {...(name === 'request-needs' ? { needs: 'high' as const } : {})}
            onApprove={noop}
            onDecline={noop}
            onPin={noop}
            onGo={noop}
            now={now}
          />
        </div>
      ) : null}
      {name === 'going' ? (
        <div className="scan-req-stack">
          <GoingCard
            device="Front door"
            name="Leo Tran"
            until={FIXTURE_NOW + COMING_MS}
            now={now}
          />
        </div>
      ) : null}
    </ScanPreviewScreen>
  );
}
