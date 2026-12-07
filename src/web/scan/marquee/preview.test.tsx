import { render } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { ScanCustomerViewReadSchema } from '../../../shared/contracts/scan-customer.ts';
import { customerSampleView } from '../../../shared/screen-sample-customer.ts';
import { MarqueePreview } from './preview.tsx';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
});

const view = (state: Parameters<typeof customerSampleView>[0]) =>
  ScanCustomerViewReadSchema.parse(customerSampleView(state));

describe('MarqueePreview', () => {
  it('draws the sample verdict with the greeting', () => {
    const { container } = render(<MarqueePreview view={view('in')} preset="validator" />);
    expect(container.textContent).toContain('Hi, Priya');
    expect(container.querySelector('[data-marquee-preview="validator"]')).not.toBeNull();
  });

  it('shows no sample holder on the idle and scan steps', () => {
    for (const step of ['idle', 'scan'] as const) {
      const { container, unmount } = render(
        <MarqueePreview view={view('in')} preset="validator" step={step} />,
      );
      expect(container.textContent).not.toContain('Priya');
      unmount();
    }
  });

  it('draws the resolved preset for auto', () => {
    const { container } = render(
      <MarqueePreview view={view('in')} preset="auto" resolved="split" />,
    );
    expect(container.querySelector('[data-marquee-preview="auto"]')).not.toBeNull();
  });

  it('draws the refused state without the sample name', () => {
    const { container } = render(<MarqueePreview view={view('desk')} preset="validator" />);
    expect(container.textContent).not.toContain('Priya');
  });
});
