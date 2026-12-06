import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { BADGE_IN_COPY } from '../../../../shared/copy/staff-sheet.ts';
import { KIOSK_CASES } from '../../visual-kiosk.tsx';
import type { KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';
import { KIOSK_PANELS } from './panels.ts';
import { SlateCard } from './slate.tsx';

afterEach(cleanup);
const brand = { name: 'Henry', logo: null } as never;

describe('see-desk', () => {
  it('draws a decorative badge glyph and no staff or reason copy', () => {
    const { container } = render(
      <SlateCard
        kind="refused"
        title={KIOSK_COPY.failure.seeDesk}
        brand={brand}
        dispatch={() => undefined}
        panels={KIOSK_PANELS}
      />,
    );
    const glyph = container.querySelector('.kview-corner');
    expect(glyph?.getAttribute('aria-hidden')).toBe('true');
    const text = screen.getByTestId('kiosk-slate').textContent ?? '';
    for (const w of [
      ...Object.values(BADGE_IN_COPY.approve.reason),
      BADGE_IN_COPY.approve.admit,
      KIOSK_COPY.staff.badgePinTitle,
    ])
      expect(text).not.toContain(w);
  });

  it('a refused badge read shows a neutral word, never a reason or a lockout', () => {
    for (const note of ['not_accepted', 'locked'] as const) {
      const state = { ...KIOSK_CASES['see-desk']?.() } as KioskState;
      const view = { screen: 'see_desk', staffNote: note } as const;
      const { container, unmount } = render(
        <KioskStage
          state={{ ...state, screen: { ...(state.screen as object), view } as never }}
          controller={{ dispatch: vi.fn(), read: vi.fn() }}
          brand={{ name: 'Henry', logoUrl: null }}
        />,
      );
      const text = container.textContent ?? '';
      expect(text).toContain(KIOSK_COPY.failure.seeDesk);
      expect(text).not.toMatch(/pin|wrong|many|locked|not accepted|badge|attempt/i);
      for (const w of [...Object.values(BADGE_IN_COPY.approve.reason), BADGE_IN_COPY.approve.admit])
        expect(text).not.toContain(w);
      unmount();
    }
  });

  it('closed and paused slates have no glyph', () => {
    const { container } = render(
      <SlateCard
        kind="closed"
        title="Closed"
        brand={brand}
        dispatch={() => undefined}
        panels={KIOSK_PANELS}
      />,
    );
    expect(container.querySelector('.kview-corner')).toBeNull();
  });
});
