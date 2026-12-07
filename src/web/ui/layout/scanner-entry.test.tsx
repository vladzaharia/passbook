import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isNativeApp } from '../../lib/native-app.ts';
import { BackToScanner, ScannerNavItem } from './scanner-entry.tsx';
import { SidebarFoot } from './sidebar-foot.tsx';

vi.mock('../../lib/org-filter.tsx', () => ({
  useAdminScope: () => undefined,
  useOrgScope: () => ({ membership: undefined }),
}));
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

describe('back to scanner in the bar', () => {
  function renderBack() {
    vi.stubGlobal('navigator', { userAgent: NATIVE });
    render(<BackToScanner />);
    return screen.getByRole('link', { name: 'Back to scanner' });
  }

  it('is a bar extra at the chip height', () => {
    const link = renderBack();
    expect(link).toHaveAttribute('data-bar-extra');
    expect(link).toHaveClass('h-9', 'pointer-coarse:h-11');
  });

  it('below sm shows the ScanLine icon only; from sm up, ArrowLeft and the text', () => {
    const link = renderBack();
    expect(link.querySelector('.lucide-scan-line')).toHaveClass('sm:hidden');
    expect(link.querySelector('.lucide-arrow-left')).toHaveClass('max-sm:hidden');
    const text = screen.getByText('Back to scanner');
    expect(text).toHaveClass('max-sm:sr-only');
    expect(text).not.toHaveClass('sr-only');
  });
});
