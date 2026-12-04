import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { useWizard } from './use-wizard.ts';
import { WizardDialog } from './wizard-dialog.tsx';
import { WizardStepper } from './wizard-stepper.tsx';
import type { WizardModel } from './wizard-types.ts';

type Id = 'one' | 'review';
const STEPS = [
  { id: 'one', title: 'Basics', heading: 'Name it' },
  { id: 'review', title: 'Review', heading: 'Check it' },
] as const;

function Harness({ reveal = true }: { reveal?: boolean }) {
  const [done, setDone] = useState(false);
  const w = useWizard<Id>({
    open: true,
    steps: STEPS,
    errors: {},
    fieldStep: {},
    onFinish: () => setDone(true),
  });
  return (
    <WizardDialog
      open
      onOpenChange={() => undefined}
      title="New thing"
      wizard={w}
      finishLabel="Create thing"
      result={
        done
          ? reveal
            ? { title: 'Copy it', body: <p>The secret</p> }
            : {
                title: 'Thing created',
                line: 'It is live.',
                next: [{ title: 'Share it' }],
                secondary: { label: 'Create another', onSelect: () => undefined },
                doneLabel: 'Finish',
                onDone: () => undefined,
              }
          : undefined
      }
    >
      <p>{w.id}</p>
    </WizardDialog>
  );
}

const motion = (reduce: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: reduce && query.includes('prefers-reduced-motion: reduce'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );

async function finish(reveal = true) {
  const user = userEvent.setup();
  render(<Harness reveal={reveal} />);
  const dialog = screen.getByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  await user.click(await within(dialog).findByRole('button', { name: 'Create thing' }));
}

afterEach(() => vi.restoreAllMocks());

describe('finish beat', () => {
  it('ticks the last marker before the result takes the dialog, which shows a DoneView with the body as children', async () => {
    motion(false);
    await finish();
    const held = screen.getByRole('dialog', { name: 'New thing' });
    expect(within(held).getByRole('button', { name: 'Review' })).toBeInTheDocument();
    expect(held.querySelector('.wl-buddy')).toBeNull();
    const reveal = await screen.findByRole('dialog', { name: /Copy it/ });
    expect(reveal.querySelectorAll('.wl-buddy')).toHaveLength(1);
    expect(reveal.querySelectorAll('[data-done-view]')).toHaveLength(1);
  });

  it('renders a DoneView md when the result has no body', async () => {
    motion(false);
    await finish(false);
    const done = await screen.findByRole('dialog', { name: /Thing created/ });
    expect(done.querySelector('[data-done-view]')).not.toBeNull();
    expect(done.querySelectorAll('.wl-buddy')).toHaveLength(1);
    expect(within(done).getByText('It is live.')).toBeInTheDocument();
    expect(within(done).getByRole('button', { name: 'Finish' })).toBeInTheDocument();
    expect(within(done).getByRole('button', { name: 'Create another' })).toBeInTheDocument();
    expect(within(done).getByText('Share it')).toBeInTheDocument();
  });

  it('skips the beat under reduced motion', async () => {
    motion(true);
    await finish();
    await waitFor(() =>
      expect(screen.getByRole('dialog', { name: /Copy it/ })).toBeInTheDocument(),
    );
  });
});

describe('WizardStepper finished', () => {
  it('shows the current step done', () => {
    const wizard = {
      steps: [
        { id: 'a', title: 'A', state: 'done' },
        { id: 'b', title: 'B', state: 'current' },
      ],
      mode: 'create',
      index: 1,
      go: () => undefined,
    } as unknown as WizardModel;
    const { rerender } = render(<WizardStepper wizard={wizard} />);
    expect(screen.queryByRole('button', { name: 'B' })).toBeNull();
    rerender(<WizardStepper wizard={wizard} finished />);
    expect(screen.getByRole('button', { name: 'B' })).toBeInTheDocument();
  });
});
