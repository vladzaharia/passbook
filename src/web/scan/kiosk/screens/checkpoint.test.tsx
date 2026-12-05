import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import type { KioskState } from '../types.ts';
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
    const badge = container.querySelector('.kview-badge svg');
    expect(badge?.querySelector('rect')).not.toBeNull();
    expect(badge?.querySelector('circle')).not.toBeNull();
    expect(badge?.innerHTML).not.toMatch(/octagon|M18 6 6 18/);
  });
});
