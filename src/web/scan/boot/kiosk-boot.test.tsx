import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ScanApi } from '../api/scan-api.ts';
import { KioskBoot } from './kiosk-boot.tsx';

vi.mock('../kiosk/use-kiosk.ts', async () => {
  const { fresh: state } = await import('../kiosk/fixtures.test-support.ts');
  return { useKiosk: () => ({ controller: { dispatch: vi.fn(), read: vi.fn() }, state: state() }) };
});

afterEach(cleanup);

describe('KioskBoot brand', () => {
  it('shows the brand the type route gave a reloaded kiosk', () => {
    const { container } = render(
      <KioskBoot
        scannerId="k-1"
        session={null}
        brand={{ name: 'Rain City Fit', accent: '#112233', logo: null }}
        api={{} as ScanApi}
        onExit={() => undefined}
      />,
    );
    expect(screen.getAllByText('Rain City Fit').length).toBeGreaterThan(0);
    expect(container.innerHTML).toContain('#112233');
  });

  it('falls back to PassBook when no brand came', () => {
    render(
      <KioskBoot scannerId="k-1" session={null} api={{} as ScanApi} onExit={() => undefined} />,
    );
    expect(screen.getAllByText('PassBook').length).toBeGreaterThan(0);
  });
});
