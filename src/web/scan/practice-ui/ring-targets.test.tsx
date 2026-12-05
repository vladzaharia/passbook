import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { heldIn } from '../machine/access-fixtures.test-support.ts';
import { states } from '../machine/fixtures.test-support.ts';
import { fakeDeps } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import { ScanStoreContext } from '../machine/use-scan-machine.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { DoorDock } from '../ui/door-dock.tsx';
import { LastScanStrip } from '../ui/last-scan-strip.tsx';
import { PracticeVisual } from '../visual-practice.tsx';
import { RING_TARGET } from './coach-ring.tsx';

const runtime = {
  camera: { hasTorch: () => false, toggleTorch: vi.fn() },
} as unknown as ScanRuntime;

function dock(outcome: ReturnType<typeof heldIn> | null): ReactNode {
  const store = createScanStore(fakeDeps().deps, states.ready());
  return (
    <ScanStoreContext.Provider value={store}>
      <DoorDock outcome={outcome} runtime={runtime} open={vi.fn()} onError={vi.fn()} handheld />
    </ScanStoreContext.Provider>
  );
}

const resolves = (action: string, container: ParentNode): boolean =>
  container.querySelector(RING_TARGET[action] ?? ':not(*)') !== null;

describe('Show me ring targets resolve in the real scanner DOM', () => {
  it('start_scanning is on the Start card', () => {
    const { container } = render(<PracticeVisual scenario="resume" />);
    expect(resolves('start_scanning', container)).toBe(true);
  });
  it('look_up is in the scanning thumb row', () => {
    const { container } = render(dock(null));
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
  it('every action in the map is covered above and a missing target fails', () => {
    expect(Object.keys(RING_TARGET).sort()).toEqual(
      ['done', 'let_in', 'look_up', 'start_scanning', 'undo'].sort(),
    );
    expect(resolves('undo', document.createElement('div'))).toBe(false);
  });
});

describe('coach layout', () => {
  it('hides the buddy seat while a coach shows, so it cannot overlap the step card', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/web/scan/practice-ui/practice.css', 'utf8');
    expect(css).toMatch(/\.scan-shell:has\(\.scan-coach\) > \.scan-buddy-seat\s*\{\s*opacity: 0;/);
  });
});
