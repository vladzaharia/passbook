import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SCAN_CHECKING_COPY } from '../../../../shared/copy/scan-checking.ts';
import { fresh } from '../fixtures.test-support.ts';
import type { KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';
import { KIOSK_PANELS } from './panels.ts';
import { SlateCard } from './slate.tsx';

vi.mock('../../camera/controller.ts', () => ({
  createCamera: () => ({ start: vi.fn(), stop: vi.fn() }),
}));
afterEach(cleanup);

const brand = { name: 'Rain City Fit', logoUrl: null };
const controller = { dispatch: vi.fn(), read: vi.fn() };

describe('the Lobby uses the shared visuals', () => {
  it('shows the shared ticket while a pass is checked, and the customer offline words', () => {
    const since = Date.now() - 6000;
    const state: KioskState = {
      ...fresh(),
      screen: { s: 'checking', source: 'pass', since, visible: true },
    };
    const { container } = render(
      <KioskStage state={state} controller={controller} brand={brand} />,
    );
    expect(container.querySelector('.kstage-check .chk')).not.toBeNull();
    expect(container.querySelector('.chk')?.getAttribute('data-glyph')).toBe('pass');
    expect(container.querySelector('h1')?.textContent).toBe(SCAN_CHECKING_COPY.offline.customer);
    expect(container.querySelector('.chk-label')).toBeNull();
    const offline: KioskState = { ...state, net: { ...state.net, online: false } };
    cleanup();
    const again = render(<KioskStage state={offline} controller={controller} brand={brand} />);
    expect(again.container.querySelector('.chk')?.getAttribute('data-phase')).toBe('offline');
    expect(again.container.querySelector('h1')?.textContent).toBe(
      SCAN_CHECKING_COPY.offline.customer,
    );
    cleanup();
    const fresh1 = { ...state, screen: { ...state.screen, since: Date.now() - 800 } } as KioskState;
    const brief = render(<KioskStage state={fresh1} controller={controller} brand={brand} />);
    expect(brief.container.querySelector('h1')?.textContent).toBe(SCAN_CHECKING_COPY.checking);
  });

  it('Back soon shows the sleeping Buddy', () => {
    const { container } = render(
      <SlateCard
        kind="paused"
        title="Back soon"
        brand={brand}
        dispatch={() => undefined}
        panels={KIOSK_PANELS}
      />,
    );
    expect(container.querySelector('.wl-buddy')?.getAttribute('data-pose')).toBe('sleep');
  });
});
