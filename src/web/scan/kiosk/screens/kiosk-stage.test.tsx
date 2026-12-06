import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import { CONFIG, fresh } from '../fixtures.test-support.ts';
import { KIOSK_TIMING } from '../timing.ts';
import type { KioskState } from '../types.ts';
import { dimmed, KioskStage } from './kiosk-stage.tsx';
import type { KioskPanels } from './panels.ts';
import { driftAt } from './use-burn-in.ts';
import { codeOf } from './use-kiosk-input.ts';

const brand = { name: 'Rain City Fit', logoUrl: null };
const ALL: KioskPanels = { lookup: true, code: true, walkin: true, help: true };
function show(state: KioskState, panels?: KioskPanels) {
  const controller = { dispatch: vi.fn(), read: vi.fn() };
  const view = render(
    <KioskStage state={state} controller={controller} brand={brand} panels={panels} />,
  );
  return { controller, ...view };
}
const text = (c: HTMLElement) => c.textContent ?? '';

describe('kiosk screens', () => {
  it('renders every case from a core state', () => {
    for (const [name, make] of Object.entries(KIOSK_CASES)) {
      const { container, unmount } = show(make());
      expect(container.querySelector('main'), name).not.toBeNull();
      unmount();
    }
  });

  it('shows the action row per settings', () => {
    const all = show(fresh(), ALL);
    for (const id of ['findMe', 'code', 'walkIn', 'leaving', 'help'])
      expect(all.container.querySelector(`[data-action="${id}"]`), id).not.toBeNull();
    all.unmount();
    const few = show(KIOSK_CASES.few?.() as KioskState, ALL);
    expect(few.container.querySelector('[data-action="findMe"]')).toBeNull();
    expect(few.container.querySelector('[data-action="walkIn"]')).toBeNull();
    expect(few.container.querySelector('[data-action="code"]')).not.toBeNull();
  });

  it('the offline desk screen does not repeat its title as a note', () => {
    const base = KIOSK_CASES['offline-desk']?.() as KioskState;
    const { queryAllByText } = show(base, ALL);
    expect(queryAllByText(/^please see the desk\.?$/i)).toHaveLength(1);
  });

  it('keeps entries during the first 10 s offline', () => {
    const base = KIOSK_CASES.offline?.() as KioskState;
    const { container } = show({ ...base, now: base.net.since + 9_999 }, ALL);
    expect(container.querySelector('[data-action="findMe"]')).not.toBeNull();
  });

  it('hides entries that need the network after 10 s offline', () => {
    const base = KIOSK_CASES.offline?.() as KioskState;
    const { container } = show({ ...base, now: base.net.since + 10_000 }, ALL);
    expect(container.querySelector('[data-action="findMe"]')).toBeNull();
  });

  it('buttons dispatch the core events', () => {
    const { container, controller } = show(fresh(), ALL);
    fireEvent.click(container.querySelector('[data-action="code"]') as Element);
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'open', to: 'code' });
    fireEvent.click(container.querySelector('[data-action="leaving"]') as Element);
    expect(controller.dispatch).toHaveBeenCalledWith({
      type: 'open',
      to: 'lookup',
      kind: CONFIG.findMeKinds[0],
      direction: 'out',
    });
    fireEvent.pointerDown(container.firstElementChild as Element);
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'touch' });
  });

  it('shows no action whose panel is not built, so no button is dead', () => {
    const none = show(fresh(), { lookup: false, code: false, walkin: false, help: false });
    expect(none.container.querySelectorAll('[data-action]')).toHaveLength(0);
    expect(none.container.querySelector('.kstage-actions')).toBeNull();
    none.unmount();
    const some = show(fresh(), { lookup: false, code: true, walkin: false, help: false });
    const ids = [...some.container.querySelectorAll('[data-action]')].map((e) =>
      e.getAttribute('data-action'),
    );
    expect(ids).toEqual(['code']);
  });

  it('a refusal offers Get help only when the help panel exists', () => {
    for (const name of ['see-desk', 'locked']) {
      const none = show(KIOSK_CASES[name]?.() as KioskState, { ...ALL, help: false });
      expect(none.container.querySelector('[data-testid="kiosk-help"]'), name).toBeNull();
      expect(none.container.querySelector('[data-testid="kiosk-done"]'), name).not.toBeNull();
      none.unmount();
      const some = show(KIOSK_CASES[name]?.() as KioskState, ALL);
      expect(some.container.querySelector('[data-testid="kiosk-help"]'), name).not.toBeNull();
      some.unmount();
    }
  });

  it('greets by first name and ends with Done', () => {
    const { controller } = show(KIOSK_CASES.welcome?.() as KioskState);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Hi, Maya');
    fireEvent.click(screen.getByTestId('kiosk-done'));
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'done' });
  });

  it('says reward ready only when the view carries it', () => {
    expect(text(show(KIOSK_CASES.reward?.() as KioskState).container)).toContain('Reward ready');
    expect(text(show(KIOSK_CASES.welcome?.() as KioskState).container)).not.toContain('Reward');
  });

  it('a refusal shows one title and no reason', () => {
    for (const name of ['see-desk', 'locked']) {
      const { container, unmount } = show(KIOSK_CASES[name]?.() as KioskState);
      const slate = container.querySelector('[data-signal="neutral"]');
      expect(slate, name).not.toBeNull();
      expect(container.querySelector('[data-signal="slate"]'), name).toBeNull();
      expect(slate?.querySelectorAll('h1')).toHaveLength(1);
      expect(slate?.querySelector('.kview-sub') === null, name).toBe(name === 'see-desk');
      unmount();
    }
  });

  it('the Done drain lasts the hold of the state it is on', () => {
    const hold = (name: string) =>
      show(KIOSK_CASES[name]?.() as KioskState)
        .container.querySelector<HTMLElement>('[data-testid="kiosk-done"]')
        ?.style.getPropertyValue('--kiosk-hold');
    expect(hold('see-desk')).toBe(`${KIOSK_TIMING.REFUSED_HOLD}ms`);
    cleanup();
    expect(hold('locked')).toBe(`${KIOSK_TIMING.REFUSED_HOLD}ms`);
    cleanup();
    expect(hold('welcome')).toBe(`${KIOSK_TIMING.OK_HOLD}ms`);
  });

  it('the lookup lock says Find me is paused, with Done and no Try again', () => {
    const { container } = show(KIOSK_CASES.locked?.() as KioskState);
    expect(container.querySelector('h1')?.textContent).toBe('Find me is paused');
    expect(container.querySelector('.kview-sub')?.textContent).toBe(
      'Get help or try again in a minute.',
    );
    expect(container.querySelector('[data-testid="kiosk-done"]')?.textContent).toBe('Done');
    expect(text(container)).not.toContain('Try again');
  });

  it('the offline desk slate carries the unstaffed help text', () => {
    const state = {
      ...(KIOSK_CASES['offline-desk']?.() as KioskState),
      rosterQualifies: false,
    };
    if (state.config)
      state.config = {
        ...state.config,
        help: { ...state.config.help, unstaffedText: 'The desk is by the door.' },
      };
    const { container } = show(state);
    expect(container.querySelector('.kview-sub')?.textContent).toBe('The desk is by the door.');
  });

  it('paused stands neutral and does not dim', () => {
    const state = KIOSK_CASES.paused?.() as KioskState;
    const { container } = show(state);
    expect(dimmed(state)).toBe(false);
    expect(container.querySelector('[data-dim]')).toBeNull();
    expect(container.querySelector('[data-signal="neutral"]')).not.toBeNull();
    expect(container.querySelector('[data-signal="slate"]')).toBeNull();
  });

  it('closed shows no personal data and dims', () => {
    for (const name of ['closed']) {
      const state = KIOSK_CASES[name]?.() as KioskState;
      const { container, unmount } = show(state);
      expect(dimmed(state)).toBe(true);
      expect(container.querySelector('[data-dim]')).not.toBeNull();
      expect(container.querySelector('.kview-actions')).toBeNull();
      expect(text(container)).not.toMatch(/Maya|@|Hi,/);
      unmount();
    }
    expect(dimmed(fresh())).toBe(false);
  });

  it('closed says when it opens, on the session zone clock, or only Closed', () => {
    const day = ['09:00-17:00'];
    const hours = { mon: day, tue: day, wed: day, thu: day, fri: day };
    const closed = (config: Partial<typeof CONFIG>, now: number): KioskState => ({
      ...fresh({ ...CONFIG, ...config }),
      halt: 'closed',
      now,
    });
    // Mon 17:30 in Los Angeles; the device clock plays no part.
    const evening = Date.UTC(2026, 2, 10, 0, 30);
    const timed = show(closed({ hours }, evening)).container;
    expect(text(timed)).toContain('Opens Tue 9:00 AM');
    const none = show(closed({ hours: null }, evening)).container;
    expect(text(none)).toContain('Closed');
    expect(text(none)).not.toContain('Opens');
  });

  it('long offline says see the desk', () => {
    expect(text(show(KIOSK_CASES['offline-desk']?.() as KioskState).container)).toContain(
      'Please see the desk',
    );
  });

  it('a lapsed plan says see the desk on the closed slate, with no input', () => {
    const lapsed: KioskState = { ...fresh(), halt: 'suspended' };
    const { container } = show(lapsed);
    expect(text(container)).toContain('Please see the desk');
    expect(container.querySelector('[data-kiosk-screen="closed"]')).not.toBeNull();
    expect(dimmed(lapsed)).toBe(true);
  });

  it('warns before the reset and can keep going', () => {
    const { controller } = show(KIOSK_CASES.idle?.() as KioskState);
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(screen.getByTestId('kiosk-keep-going'));
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'touch' });
  });

  it('counts the idle warning down from the injected clock, with no timer of its own', () => {
    vi.useFakeTimers();
    const state = KIOSK_CASES.idle?.() as KioskState;
    const view = render(
      <KioskStage state={state} controller={{ dispatch: vi.fn(), read: vi.fn() }} brand={brand} />,
    );
    const count = () => view.container.querySelector('.kiosk-idle-ring b')?.textContent;
    expect(count()).toBe('8');
    act(() => vi.advanceTimersByTime(3000));
    expect(count()).toBe('8');
    view.rerender(
      <KioskStage
        state={{ ...state, now: state.now + 3000 }}
        controller={{ dispatch: vi.fn(), read: vi.fn() }}
        brand={brand}
      />,
    );
    expect(count()).toBe('5');
    vi.useRealTimers();
  });

  it('draws no finder when the pass entry is off', () => {
    const { container } = show(
      fresh({
        ...CONFIG,
        entries: { pass: false, findMe: true, code: true, walkIn: false, leaving: false },
      }),
    );
    expect(container.querySelector('[data-testid="kiosk-finder"]')).toBeNull();
  });
});

describe('burn-in and input', () => {
  it('drifts 6 px at most and comes back', () => {
    const seen = new Set<string>();
    for (let n = 0; n < 9; n++) {
      const { x, y } = driftAt(n);
      expect(Math.abs(x)).toBeLessThanOrEqual(6);
      expect(Math.abs(y)).toBeLessThanOrEqual(6);
      seen.add(`${x},${y}`);
    }
    expect(seen.size).toBe(9);
    expect(driftAt(9)).toEqual(driftAt(0));
  });

  it('reads a code, the link on a tag, and nothing from a bare uid', () => {
    const o = ['https://x.test'];
    expect(codeOf({ method: 'camera', code: ' ABC-123 ' }, o)).toBe('ABC-123');
    expect(
      codeOf(
        {
          method: 'nfc',
          tag: {
            tech: 'unknown',
            source: 'webnfc',
            ndef: { type: 'U', value: 'https://x.test/p/1' },
          },
        },
        o,
      ),
    ).toBe('https://x.test/p/1');
    expect(
      codeOf({ method: 'nfc', tag: { tech: 'unknown', source: 'webnfc', uid: '04aabbcc' } }, o),
    ).toBeNull();
    expect(codeOf({ method: 'camera', code: '' }, o)).toBeNull();
  });

  it('keeps every screen stylesheet under the size limit', async () => {
    const { readdirSync, readFileSync } = await import('node:fs');
    const dir = 'src/web/scan/kiosk/screens';
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.css')))
      expect(readFileSync(`${dir}/${f}`, 'utf8').split('\n').length, f).toBeLessThan(300);
  });

  it('the stylesheet stills the finder under reduced motion', async () => {
    const { readFileSync } = await import('node:fs');
    const css = readFileSync('src/web/scan/kiosk/screens/kiosk-idle.css', 'utf8');
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*kiosk-finder-bracket/);
    expect(css).toMatch(/data-motion="less"/);
  });
});
