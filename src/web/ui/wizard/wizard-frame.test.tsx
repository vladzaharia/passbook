import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { useWizard } from './use-wizard.ts';
import { WizardFrame } from './wizard-frame.tsx';

type Id = 'one' | 'review';
const STEPS = [
  { id: 'one', title: 'Basics', heading: 'Name it' },
  { id: 'review', title: 'Review', heading: 'Check it' },
] as const;

function Harness({ reveal = false, onCancel = () => undefined }) {
  const [done, setDone] = useState(false);
  const w = useWizard<Id>({
    open: true,
    steps: STEPS,
    errors: {},
    fieldStep: {},
    onFinish: () => setDone(true),
  });
  return (
    <WizardFrame
      title="New thing"
      wizard={w}
      finishLabel="Create thing"
      onCancel={onCancel}
      review={{
        step: 'review',
        sections: [{ id: 'one', title: 'Basics', items: [{ label: 'Name', value: 'CI' }] }],
        onEdit: w.go,
      }}
      result={
        done
          ? reveal
            ? { title: 'Copy it', body: <p>The secret</p> }
            : { title: 'Thing created', line: 'It is live.', onDone: () => undefined }
          : undefined
      }
    >
      <p>{w.id}</p>
    </WizardFrame>
  );
}

describe('WizardFrame', () => {
  it('puts the title in the h1, shows the rail from 43.5rem by container query and Cancel in the page', async () => {
    const onCancel = vi.fn();
    render(<Harness onCancel={onCancel} />);
    expect(screen.getByRole('heading', { level: 1, name: 'New thing' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Name it' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Steps' });
    expect(nav.className).toContain('@[43.5rem]:w-52');
    expect(nav.querySelector('ol')?.className).toContain('@[43.5rem]:flex');
    expect(nav.firstElementChild?.className).toContain('@[43.5rem]:hidden');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows WizardReview on the review step, with Edit going back', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.queryByRole('region', { name: 'Basics' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('region', { name: 'Basics' })).toBeInTheDocument();
    expect(screen.queryByText('review')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Edit basics' }));
    expect(screen.getByText('one')).toBeInTheDocument();
  });

  it('ends on a DoneView md without the form', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create thing' }));
    await waitFor(() => expect(document.querySelector('[data-done-view]')).not.toBeNull());
    expect(screen.getByRole('heading', { level: 1, name: /Thing created/ })).toBeInTheDocument();
    expect(screen.getByText('It is live.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Steps' })).toBeNull();
    expect(document.querySelectorAll('.wl-buddy')).toHaveLength(1);
  });

  it('shows a key reveal body under the DoneView', async () => {
    const user = userEvent.setup();
    render(<Harness reveal />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create thing' }));
    const done = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-done-view]');
      if (!el) throw new Error('no done view');
      return el;
    });
    expect(within(done).getByText('The secret')).toBeInTheDocument();
  });
});
