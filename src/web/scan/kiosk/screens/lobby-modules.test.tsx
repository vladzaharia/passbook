import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONFIG,
  fresh,
  SCREEN_CAMERA_ONLY,
  SCREEN_EMPTY,
  SCREEN_INFO,
} from '../fixtures.test-support.ts';
import { Attract } from './attract.tsx';
import { lobbyScreen } from './lobby-modules.tsx';

const brand = { name: 'Rain City Fit', logoUrl: null };

afterEach(cleanup);

const draw = (
  screen: typeof SCREEN_INFO | undefined,
  camera: 'live' | 'unavailable' | 'decoder_failed',
  nfc = false,
) =>
  render(
    <Attract
      state={fresh({ ...CONFIG, ...(screen ? { screen } : {}) })}
      brand={brand}
      dispatch={vi.fn()}
      video={document.createElement('video')}
      park={{ current: null }}
      camera={camera}
      nfc={nfc}
      panels={{ help: true, walkin: false } as never}
      checking={false}
    />,
  ).container;

describe('Lobby accepted here and how to scan', () => {
  it('draws the tiles and the pass names from config.screen', () => {
    const c = draw(SCREEN_INFO, 'live', true);
    const mod = c.querySelector('[data-testid="kiosk-accepted"]');
    expect(mod?.textContent).toContain('Phone wallet');
    expect(mod?.textContent).toContain('Card or tag');
    expect(mod?.textContent).toContain('Printed pass');
    expect(mod?.textContent).toContain('Member');
    expect(c.querySelector('[data-testid="kiosk-howto"]')?.textContent).toContain('Tap');
  });

  it('falls back to the device ways when the server sends no screen', () => {
    const c = draw(undefined, 'live', true);
    const mod = c.querySelector('[data-testid="kiosk-accepted"]');
    expect(mod?.textContent).toContain('Card or tag');
    expect(mod?.textContent).not.toContain('Member');
    expect(c.querySelectorAll('[data-testid="kiosk-howto"] .sm-way')).toHaveLength(2);
  });

  it('camera only: no card tile', () => {
    const c = draw(SCREEN_CAMERA_ONLY, 'live');
    expect(c.querySelector('[data-testid="kiosk-accepted"]')?.textContent).not.toContain(
      'Card or tag',
    );
  });

  it('a camera that failed to decode is not live: no print tile', () => {
    const c = draw(SCREEN_INFO, 'decoder_failed', true);
    expect(c.querySelector('[data-testid="kiosk-accepted"]')?.textContent).not.toContain(
      'Printed pass',
    );
  });

  it('draws no module when media and ways are empty, and keeps the strip', () => {
    const c = draw(SCREEN_EMPTY, 'unavailable');
    expect(c.querySelector('[data-testid="kiosk-accepted"]')).toBeNull();
    expect(c.querySelector('[data-testid="kiosk-howto"]')).toBeNull();
    expect(c.querySelector('[data-testid="kiosk-checkpoint"]')).not.toBeNull();
  });

  it('draws nothing from the device when it has no camera or tap', () => {
    const c = draw(undefined, 'unavailable', false);
    expect(c.querySelector('[data-testid="kiosk-accepted"]')).toBeNull();
  });

  it('shows no ids, keys or art hashes, and the Camera chip is gone', () => {
    const c = draw(SCREEN_INFO, 'live');
    expect(c.innerHTML).not.toMatch(/aaaaaaaaaaaaaaa|data-key|template/i);
    expect(c.querySelector('.kiosk-lens')).toBeNull();
    expect(c.innerHTML).not.toContain('innerHTML');
  });
});

describe('lobbyScreen', () => {
  it('uses the live ways, not the server ways', () => {
    const info = lobbyScreen({ ...SCREEN_INFO, ways: ['nfc'] }, true, false);
    expect(info.ways).toEqual(['camera']);
  });

  it('drops tag without live nfc, keeps order', () => {
    expect(lobbyScreen(SCREEN_INFO, true, false).media).toEqual(['wallet', 'print']);
    expect(lobbyScreen(SCREEN_INFO, true, true).media).toEqual(['wallet', 'tag', 'print']);
  });

  it('drops print when the camera is lost', () => {
    expect(lobbyScreen(SCREEN_INFO, false, true).media).toEqual(['wallet', 'tag']);
    expect(lobbyScreen(SCREEN_INFO, false, false).media).toEqual([]);
  });
});
