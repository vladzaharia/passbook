import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { ALL_STEPS } from '../../../shared/staff-training/rounds.ts';
import { AskHelp } from '../help/ask-help.tsx';
import type { RequesterHelp } from '../help/requester.ts';
import { heldIn } from '../machine/access-fixtures.test-support.ts';
import { fixtureOutcome, states } from '../machine/fixtures.test-support.ts';
import { fakeDeps } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import { ScanStoreContext } from '../machine/use-scan-machine.ts';
import { SheetActions } from '../result/sheet-actions.tsx';
import { ApprovalDock } from '../ui/approval-dock.tsx';
import { BarControls } from '../ui/bar-controls.tsx';
import { LastScanStrip } from '../ui/last-scan-strip.tsx';
import { PracticeVisual } from '../visual-practice.tsx';
import { RING_TARGET, RINGLESS } from './coach-ring.tsx';

function dock(outcome: ReturnType<typeof heldIn> | null): ReactNode {
  const store = createScanStore(fakeDeps().deps, states.ready());
  return (
    <ScanStoreContext.Provider value={store}>
      <SheetActions outcome={outcome} handheld />
    </ScanStoreContext.Provider>
  );
}

const scanStore = ({ children }: { children: ReactNode }) => (
  <ScanStoreContext.Provider value={createScanStore(fakeDeps().deps, states.ready())}>
    {children}
  </ScanStoreContext.Provider>
);

const resolves = (
  action: string,
  container: ParentNode,
  surface: 'handheld' | 'operator' = 'handheld',
): boolean => container.querySelector(RING_TARGET[action]?.[surface] ?? ':not(*)') !== null;

describe('Show me ring targets resolve in the real scanner DOM', () => {
  it('start_scanning is on the Start card', () => {
    const { container } = render(<PracticeVisual scenario="resume" />);
    expect(resolves('start_scanning', container)).toBe(true);
  });
  it('look_up is the bar Type control', () => {
    const { container } = render(
      <BarControls
        controls={{ camera: null, nfc: null, type: true, reader: false }}
        nfcOn={false}
        onCamera={vi.fn()}
        onNfc={vi.fn()}
        onType={vi.fn()}
        onReader={vi.fn()}
      />,
    );
    expect(resolves('look_up', container)).toBe(true);
  });
  it('undo is on an undoable last-scan strip', () => {
    const { container } = render(
      <LastScanStrip entry={{ kind: 'ok', title: 'Taylor', meta: '6:42 PM', undoable: true }} />,
    );
    expect(resolves('undo', container)).toBe(true);
  });
  it('done is the verdict dock primary', () => {
    const { container } = render(dock(heldIn()));
    expect(resolves('done', container)).toBe(true);
  });
  it('let_in is the verdict dock Let in', () => {
    const o = {
      ...heldIn(),
      occupancy: undefined,
      overridable: true,
      action: { id: 'a', label: 'Let in' },
    } as unknown as ReturnType<typeof heldIn>;
    const { container } = render(dock(o));
    expect(resolves('let_in', container)).toBe(true);
  });
  it('ask_manager is the Ask a manager button', () => {
    const help = {
      stage: { s: 'idle' },
      busy: false,
      ask: vi.fn(),
      cancel: vi.fn(),
    } as unknown as RequesterHelp;
    const { container } = render(<AskHelp help={help} onPin={vi.fn()} />);
    expect(resolves('ask_manager', container)).toBe(true);
    expect(resolves('ask_manager', container, 'operator')).toBe(true);
  });
  it('manager_pin rings the Greenlight PIN primary', () => {
    const { container } = render(
      <ApprovalDock
        outcome={fixtureOutcome('heads_up', 'needs_approval', {
          approvals: true,
          action: { id: 'redeem', label: 'Redeem', kind: 'add' },
        })}
        approval={{
          managers: [{ id: 'm1', name: 'Maya Ruiz', role: 'manager' }],
          code: false,
          approvals: 'managers',
          onApprove: vi.fn(),
        }}
        busy={false}
      />,
      { wrapper: scanStore },
    );
    expect(resolves('manager_pin', container)).toBe(true);
  });
  it('a missing target does not resolve', () => {
    expect(resolves('undo', document.createElement('div'))).toBe(false);
  });
  it('every action of every step either has a ring target or is on the ring-less list', () => {
    for (const step of ALL_STEPS)
      for (const a of [...step.actions, ...step.beats.map((b) => b.action)])
        expect(a in RING_TARGET || RINGLESS.includes(a), `${step.id}: ${a}`).toBe(true);
  });
});

describe('coach layout', () => {
  it('hides the buddy seat while a coach shows, so it cannot overlap the step card', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/web/scan/practice-ui/practice.css', 'utf8');
    expect(css).toMatch(/\.scan-shell:has\(\.scan-coach\) > \.scan-buddy-seat\s*\{\s*opacity: 0;/);
  });
  it('the card takes dark tokens only in the dark theme', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/web/scan/practice-ui/practice.css', 'utf8');
    expect(css).not.toMatch(/,\s*\.scan-practice-card\s*\{[^}]*#0f1a2e/);
    expect(css).toMatch(/:root\[data-theme="dark"\] \.scan-practice-card/);
  });
});

const SCAN_ROOT = join(import.meta.dirname, '..');

const scanSources = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return scanSources(p);
    return f !== 'coach-ring.tsx' &&
      /\.tsx?$/.test(f) &&
      !/\.test(-support)?\.tsx?$|\.test-support\.ts$/.test(f)
      ? [
          readFileSync(p, 'utf8')
            .split('\n')
            .filter((l) => !/^\s*(\/\/|\/?\*)/.test(l))
            .join('\n'),
        ]
      : [];
  });

// Ids the source renders indirectly (a template or a ternary), each with the text that renders it.
const TEMPLATED: Record<string, string> = {
  'scan-action-check-in': 'data-testid={`scan-action-${', // verdict-card and record-actions: one per action id
  'dock-let-in': "'dock-let-in'", // sheet-actions: a ternary on the verb kind
  'dock-tap-out': '`dock-tap-${', // sheet-actions: one per direction
  'accepted-tab-email': 'data-testid={`accepted-tab-${', // accepted-panel: one per form kind
};

describe('every ring target is rendered somewhere under src/web/scan', () => {
  const sources = scanSources(SCAN_ROOT).join('\n');
  const rendered = (name: string, isClass: boolean): boolean => {
    if (isClass) return sources.includes(name);
    const tpl = TEMPLATED[name];
    return (
      sources.includes(`data-testid="${name}"`) ||
      sources.includes(`data-testid: '${name}'`) ||
      (tpl !== undefined && sources.includes(tpl))
    );
  };
  const entries = Object.entries(RING_TARGET).flatMap(([action, per]) =>
    Object.entries(per).map(([surface, sel]) => ({ action, surface, sel: sel as string })),
  );
  it.each(entries)('$action ($surface): $sel', ({ sel }) => {
    const alternatives = sel.split(',').map((alt) =>
      [...alt.matchAll(/data-testid="([^"]+)"|\.([\w-]+)/g)].map((m) => ({
        name: (m[1] ?? m[2]) as string,
        isClass: !m[1],
      })),
    );
    const live = alternatives.some((parts) => parts.every((p) => rendered(p.name, p.isClass)));
    expect(live).toBe(true);
  });
});
