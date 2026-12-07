import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { DesignerLayout } from './layout.tsx';

const phone = () =>
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('max-width: 639'),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe('designer layout with nothing to preview', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('shows the empty state in the stage and leaves out the phone notice', () => {
    phone();
    render(
      <DesignerLayout
        templateId="t"
        structure={null}
        preview={<p>{COPY.pickDesign}</p>}
        issues={null}
        empty
      />,
    );
    expect(screen.getByText('Pick a design to preview')).toBeInTheDocument();
    expect(screen.queryByText('Preview only')).toBeNull();
  });

  it('keeps the phone notice when there is a preview', () => {
    phone();
    render(<DesignerLayout templateId="t" structure={null} preview={<p>card</p>} issues={null} />);
    expect(screen.getByText('Preview only')).toBeInTheDocument();
  });
});
