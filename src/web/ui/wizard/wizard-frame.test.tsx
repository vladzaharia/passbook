import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Plus } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { useWizard } from './use-wizard.ts';
import { WizardFrame } from './wizard-frame.tsx';

type Id = 'one' | 'review';
const STEPS = [
  { id: 'one', title: 'Basics', heading: 'Name it' },
  { id: 'review', title: 'Review', heading: 'Check it' },
] as const;

function Harness({
  reveal = false,
  mood,
  onCancel = () => undefined,
  extra = {},
}: {
  reveal?: boolean;
  mood?: 'happy' | 'sad';
  onCancel?: () => void;
  extra?: Partial<ComponentProps<typeof WizardFrame<Id>>>;
}) {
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
      {...extra}
      review={{
        step: 'review',
        sections: [{ id: 'one', title: 'Basics', items: [{ label: 'Name', value: 'CI' }] }],
        onEdit: w.go,
      }}
      result={
        done
          ? reveal
            ? { title: 'Copy it', body: <p>The secret</p> }
            : {
                title: 'Thing created',
                line: 'It is live.',
                onDone: () => undefined,
                ...(mood ? { mood } : {}),
              }
          : undefined
      }
    >
      <p>{w.id}</p>
    </WizardFrame>
  );
}

afterEach(() => vi.unstubAllGlobals());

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

  it('moves focus to the step heading when the step changes', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'Check it' })).toHaveFocus(),
    );
    await user.click(screen.getByRole('button', { name: 'Edit basics' }));
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 2, name: 'Name it' })).toHaveFocus(),
    );
  });

  it('focuses the result title when the result arrives', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create thing' }));
    const h1 = await screen.findByRole('heading', { level: 1, name: /Thing created/ });
    expect(h1).toHaveAttribute('tabindex', '-1');
    await waitFor(() => expect(h1).toHaveFocus());
  });

  it('seats a sad buddy when the result says mood sad, and a happy one otherwise', async () => {
    const user = userEvent.setup();
    const { container, unmount } = render(<Harness mood="sad" />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create thing' }));
    await screen.findByRole('heading', { level: 1, name: /Thing created/ });
    await waitFor(() => expect(container.querySelector('[data-mood="sad"]')).not.toBeNull());
    unmount();
    const happy = render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create thing' }));
    await screen.findByRole('heading', { level: 1, name: /Thing created/ });
    await waitFor(() =>
      expect(happy.container.querySelector('[data-mood="happy"]')).not.toBeNull(),
    );
  });

  it('shows the aside as a stage at 1024 and up only', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 1024px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const { container } = render(
      <Harness extra={{ aside: <p>Live view</p>, asideLabel: 'Pass' }} />,
    );
    expect(screen.getByRole('complementary', { name: 'Pass' })).toHaveTextContent('Live view');
    expect(container.querySelector('[data-staged]')).not.toBeNull();
    expect(
      container
        .querySelector<HTMLElement>('[data-staged]')
        ?.style.getPropertyValue('--wl-wizard-bar'),
    ).toBe('0px');
  });

  it('hides the aside below 1024', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(<Harness extra={{ aside: <p>Live view</p> }} />);
    expect(screen.queryByText('Live view')).toBeNull();
  });

  it('puts barMenu actions beside Back and Next', async () => {
    const onSelect = vi.fn();
    render(<Harness extra={{ barMenu: [{ label: 'Skip for now', icon: Plus, onSelect }] }} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Skip for now' }));
    expect(onSelect).toHaveBeenCalled();
  });
});
