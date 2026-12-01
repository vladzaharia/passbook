import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import { CONFIG, fresh, T0 } from '../fixtures.test-support.ts';
import type { KioskScreen, KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';

const cam = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock('../../camera/controller.ts', () => ({
  createCamera: () => ({ start: cam.start, stop: cam.stop }),
}));

const brand = { name: 'Rain City Fit', logoUrl: null };
const controller = { dispatch: vi.fn(), read: vi.fn() };
const at = (state: KioskState, screen: KioskScreen): KioskState => ({ ...state, screen });
const stage = (state: KioskState) => (
  <KioskStage state={state} controller={controller} brand={brand} />
);

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('kiosk input stays live', () => {
  it('keeps one camera across checking, the result and home', () => {
    const view = render(stage(fresh()));
    expect(cam.start).toHaveBeenCalledTimes(1);
    const checking: KioskScreen = { s: 'checking', source: 'pass', since: T0, visible: true };
    const welcome: KioskScreen = {
      s: 'view',
      view: { screen: 'welcome', greet: 'Maya' },
      since: T0,
      picked: [],
      via: 'pass',
    };
    for (const screen of [checking, welcome, { s: 'home' } as KioskScreen]) {
      view.rerender(stage(at(fresh(), screen)));
      expect(view.container.querySelectorAll('video')).toHaveLength(1);
    }
    expect(cam.start).toHaveBeenCalledTimes(1);
    expect(cam.stop).not.toHaveBeenCalled();
  });

  it('stops on a halt', () => {
    const view = render(stage(fresh()));
    view.rerender(stage({ ...fresh(), halt: 'paused' }));
    expect(cam.stop).toHaveBeenCalled();
  });

  it('keeps reading while closed', () => {
    const view = render(stage(fresh()));
    view.rerender(stage({ ...fresh(), halt: 'closed' }));
    expect(cam.stop).not.toHaveBeenCalled();
    expect(cam.start).toHaveBeenCalledTimes(1);
  });
});

describe('kiosk offline', () => {
  const offline = (rosterQualifies: boolean): KioskState => ({
    ...(KIOSK_CASES['offline-desk']?.() as KioskState),
    rosterQualifies,
  });

  it('keeps the finder and the camera when the roster qualifies', () => {
    const { container } = render(stage(offline(true)));
    expect(container.querySelector('[data-testid="kiosk-finder"]')).not.toBeNull();
    expect(container.textContent).not.toContain('Please see the desk');
    expect(cam.start).toHaveBeenCalledTimes(1);
  });

  it('shows the see-desk slate with the camera off when it does not', () => {
    const { container } = render(stage(offline(false)));
    expect(container.textContent).toContain('Please see the desk');
    expect(container.querySelector('[data-testid="kiosk-finder"]')).toBeNull();
    expect(cam.start).not.toHaveBeenCalled();
  });
});

describe('the title', () => {
  const nfcOn: KioskState = fresh({
    ...CONFIG,
    nfcReader: { ...CONFIG.nfcReader, use: true },
  });

  it('says tap only when an NFC input is wired', () => {
    vi.stubGlobal('NDEFReader', class {});
    expect(render(stage(nfcOn)).container.querySelector('h1')?.textContent).toMatch(/tap/i);
    cleanup();
    vi.unstubAllGlobals();
    const h1 = render(stage(nfcOn)).container.querySelector('h1')?.textContent;
    expect(h1).not.toMatch(/tap/i);
    expect(h1).toBe('Hold up your pass');
  });
});
