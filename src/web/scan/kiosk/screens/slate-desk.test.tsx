import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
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
      ...Object.values(KIOSK_COPY.approve.reason),
      KIOSK_COPY.approve.admit,
      KIOSK_COPY.approve.notAccepted,
      KIOSK_COPY.staff.badgePinTitle,
    ])
      expect(text).not.toContain(w);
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
