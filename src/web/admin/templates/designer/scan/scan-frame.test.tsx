import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../../../lib/test-utils.tsx';
import { ScanShell } from '../../../../scan/ui/scan-shell.tsx';
import { ScanBoundary } from './scan-boundary.tsx';
import { ScanFrame } from './scan-frame.tsx';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const media = (matches: boolean) => () => ({
  matches,
  addEventListener: () => {},
  removeEventListener: () => {},
});

describe('scan frame width', () => {
  const shell = () => {
    const doc = (screen.getByTitle('Scan preview') as HTMLIFrameElement).contentDocument;
    return doc?.querySelector('main.scan-shell');
  };
  const preview = (device: 'phone' | 'ipad') => (
    <ScanFrame device={device} theme="light" label="Scan preview">
      <ScanShell surface="phone" tint="green" card={<div className="scan-result" />} />
    </ScanFrame>
  );

  it('lays the scanner out for the frame, not for the browser window around it', () => {
    vi.stubGlobal('matchMedia', media(true));
    render(preview('phone'));
    expect(shell()).not.toBeNull();
    expect(shell()).not.toHaveAttribute('data-wide');
  });

  it('shows the side pane when the frame itself is wide', () => {
    vi.stubGlobal('matchMedia', media(false));
    const frameWindow = vi
      .spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get')
      .mockReturnValue({ matchMedia: media(true) } as unknown as Window);
    render(preview('ipad'));
    expect(frameWindow).toHaveBeenCalled();
    expect(shell()).toHaveAttribute('data-wide');
  });
});

describe('scan frame under Trusted Types', () => {
  it('builds its page without document.write', async () => {
    const write = vi.spyOn(Document.prototype, 'write').mockImplementation(() => {
      throw new TypeError("This document requires 'TrustedHTML' assignment.");
    });
    render(
      <ScanFrame device="phone" theme="light" label="Scan preview">
        <p>Inside</p>
      </ScanFrame>,
    );
    const doc = (screen.getByTitle('Scan preview') as HTMLIFrameElement).contentDocument;
    expect(doc?.getElementById('root')).not.toBeNull();
    expect(doc?.querySelector('meta[name="viewport"]')).not.toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('scan boundary', () => {
  it('shows the reason and a way back instead of the app-wide error', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onBack = vi.fn();
    function Boom(): never {
      throw new Error('bad shape');
    }
    render(
      <ScanBoundary onBack={onBack}>
        <Boom />
      </ScanBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Scan screen failed to load: bad shape');
    await userEvent.click(screen.getByRole('button', { name: 'Back to Pass' }));
    expect(onBack).toHaveBeenCalled();
  });
});
