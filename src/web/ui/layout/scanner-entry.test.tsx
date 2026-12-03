import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isNativeApp } from '../../lib/native-app.ts';
import { BackToScanner, ScannerNavItem } from './scanner-entry.tsx';
import { SidebarFoot } from './sidebar-foot.tsx';

vi.mock('../../lib/workbench-bridge.ts', () => ({
  QUIET_AFTER: 3,
  bridgeLabel: () => 'Events',
  useBridgeOrigin: () => null,
  useWorkbenchBridge: () => null,
}));

const NATIVE = 'Mozilla/5.0 PassBookStaff/1.0.0 (ios)';

afterEach(() => vi.unstubAllGlobals());

describe('native marker', () => {
  it('detects the staff app user agent only', () => {
    expect(isNativeApp(NATIVE)).toBe(true);
    expect(isNativeApp('Mozilla/5.0 Safari')).toBe(false);
    expect(isNativeApp(undefined)).toBe(false);
  });
});

describe('scanner entry', () => {
  it('shows nothing outside the app', () => {
    const { container } = render(
      <>
        <ScannerNavItem />
        <BackToScanner />
        <SidebarFoot />
      </>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('links to /scan inside the app', () => {
    vi.stubGlobal('navigator', { userAgent: NATIVE });
    render(
      <>
        <SidebarFoot />
        <BackToScanner />
      </>,
    );
    expect(screen.getByRole('link', { name: 'Scanner' })).toHaveAttribute('href', '/scan');
    expect(screen.getByRole('link', { name: 'Back to scanner' })).toHaveAttribute('href', '/scan');
  });
});
