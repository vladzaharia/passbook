import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PICTOGRAMS } from '../../../../generated/pictograms.ts';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import type { KioskState } from '../types.ts';
import { Attract } from './attract.tsx';
import { Checkpoint } from './checkpoint.tsx';
import { KioskStage } from './kiosk-stage.tsx';

const brand = { name: 'Rain City Fit', logoUrl: null };
const show = (state: KioskState) =>
  render(
    <KioskStage state={state} controller={{ dispatch: vi.fn(), read: vi.fn() }} brand={brand} />,
  );

afterEach(cleanup);

describe('kiosk guest face', () => {
  it('Checkpoint says only Works here and draws every form', () => {
    const { container, getByText } = render(<Checkpoint status="ready" />);
    expect(getByText('Works here')).toBeTruthy();
    const art = container.querySelector('.kcp-art') as HTMLElement;
    expect(art.getAttribute('aria-hidden')).toBe('true');
    expect(art.textContent).toBe('');
    // Three laps of eight forms keep the belt full at any width.
    expect(container.querySelectorAll('.kcp-cell')).toHaveLength(24);
    expect(container.querySelector('.kcp-arch .kcp-buddy')).not.toBeNull();
  });

  it('the attract face shows the strip and the hold-up hero until the camera is live', () => {
    const base = KIOSK_CASES.attract?.() as KioskState;
    const { container } = show(base);
    expect(container.querySelector('[data-testid="kiosk-checkpoint"]')).not.toBeNull();
    const hero = container.querySelector('[data-testid="kiosk-hero"] svg');
    expect(hero).not.toBeNull();
    expect(container.querySelector('.kstage-buddy')).toBeNull();
  });

  it('Please see the desk carries the desk drawing, not a cross or octagon', () => {
    const base = KIOSK_CASES['offline-desk']?.() as KioskState;
    const { container, getByText } = show(base);
    expect(getByText(/please see the desk/i)).toBeTruthy();
    const badge = container.querySelector('.kview-badge .kpicto');
    const want = document.createElement('span');
    want.innerHTML = PICTOGRAMS.desk;
    expect(badge?.innerHTML).toBe(want.innerHTML);
  });

  it('the locked slate does not send the guest to the desk', () => {
    const base = KIOSK_CASES.locked?.() as KioskState;
    const { container } = show(base);
    expect(container.querySelector('.kview-badge .kpicto')).toBeNull();
    expect(container.querySelector('.kview-badge svg')).not.toBeNull();
  });

  it('the hold-up hero is absent while the camera is live', () => {
    const base = KIOSK_CASES.attract?.() as KioskState;
    const draw = (camera: 'live' | 'off') =>
      render(
        <Attract
          state={base}
          brand={brand}
          dispatch={vi.fn()}
          video={document.createElement('video')}
          park={{ current: null }}
          camera={camera}
          nfc={false}
          panels={{ help: true, walkin: false } as never}
          checking={false}
        />,
      ).container;
    expect(draw('live').querySelector('[data-testid="kiosk-hero"]')).toBeNull();
    cleanup();
    expect(draw('off').querySelector('[data-testid="kiosk-hero"]')).not.toBeNull();
  });

  it('Still there? carries the hand icon', () => {
    const base = KIOSK_CASES.idle?.() as KioskState;
    const { container } = show(base);
    expect(
      container.querySelector('[data-testid="kiosk-idle"] h2 .kiosk-idle-hand'),
    ).not.toBeNull();
  });
});
