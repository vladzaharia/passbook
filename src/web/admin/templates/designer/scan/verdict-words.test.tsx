import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ScanDisplayDocSchema } from '@/passkit/template/scan-display/schema.ts';
import '../../../../lib/test-utils.tsx';
import { sampleDoc } from '../fixtures.ts';
import type { Editor } from '../shared/outline/outline-ui.tsx';
import { scanIssues } from './document.ts';
import { VerdictWords, withVerdictSlot } from './verdict-words.tsx';

const base = ScanDisplayDocSchema.parse({ v: 1, header: {} });

function Harness({ onDisplay }: { onDisplay: (display: typeof base) => void }) {
  const [display, setDisplay] = useState(base);
  const editor = {
    display,
    onChange: (next: typeof base) => {
      setDisplay(next);
      onDisplay(next);
    },
  } as unknown as Editor;
  return <VerdictWords editor={editor} />;
}

describe('verdict words group', () => {
  it('round-trips words, sub and icon through the template schema', () => {
    let display = withVerdictSlot(base, 'in', { word: 'Come in' });
    display = withVerdictSlot(display, 'in', { sub: 'Enjoy the show', icon: 'star' });
    display = withVerdictSlot(display, 'value', { word: 'Paid' });
    expect(ScanDisplayDocSchema.parse(display).customer?.verdict).toEqual({
      in: { word: 'Come in', sub: { kind: 'text', text: 'Enjoy the show' }, icon: 'star' },
      value: { word: 'Paid' },
    });
  });

  it('omits the keys when fields are emptied', () => {
    let display = withVerdictSlot(base, 'out', { word: 'Bye', icon: 'wave' });
    display = withVerdictSlot(display, 'out', { word: '', icon: null });
    expect(display.customer).toBeUndefined();
    display = withVerdictSlot(display, 'in', { word: 'Hi' });
    display = withVerdictSlot(display, 'in', { word: '' });
    expect('customer' in display).toBe(false);
  });

  it('shows the lint error for a refused word and blocks the save', async () => {
    const user = userEvent.setup();
    let latest = base;
    render(<Harness onDisplay={(d) => (latest = d)} />);
    await user.type(
      within(screen.getByRole('group', { name: 'In' })).getByRole('textbox', { name: 'Word' }),
      'Denied',
    );
    expect(
      screen.getByText('Say where to go, not that something was refused.'),
    ).toBeInTheDocument();
    const doc = sampleDoc();
    const errors = scanIssues({ ...doc, manifest: { ...doc.manifest, scan: { display: latest } } });
    expect(errors.some((issue) => issue.severity === 'error')).toBe(true);
  });

  it('shows the default as a placeholder', () => {
    render(<Harness onDisplay={() => {}} />);
    expect(
      within(screen.getByRole('group', { name: 'In' })).getByRole('textbox', { name: 'Word' }),
    ).toHaveAttribute('placeholder', 'Go');
  });
});
