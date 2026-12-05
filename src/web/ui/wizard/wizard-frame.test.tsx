import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Plus } from 'lucide-react';
import { type ComponentProps, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { FormField } from '../field.tsx';
import { Input } from '../input.tsx';
import { useWizard } from './use-wizard.ts';
import { WizardFrame } from './wizard-frame.tsx';

type Id = 'one' | 'review';
const STEPS = [
  { id: 'one', title: 'Basics', heading: 'Name it' },
  { id: 'review', title: 'Review', heading: 'Check it' },
] as const;

function Harness({
  reveal = false,
  onCancel = () => undefined,
  extra = {},
  fields = false,
  convention,
}: {
  reveal?: boolean;
  fields?: boolean;
  convention?: 'required' | 'optional';
  onCancel?: () => void;
  extra?: Partial<
    Pick<
      ComponentProps<typeof WizardFrame<Id>>,
      'aside' | 'asideLabel' | 'barMenu' | 'breadcrumbs' | 'badge'
    >
  >;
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
      {...(convention ? { convention } : {})}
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
            : { title: 'Thing created', line: 'It is live.', onDone: () => undefined }
          : undefined
      }
    >
      <p>{w.id}</p>
      {fields ? (
        <>
          <FormField label="Name" required>
            {(p) => <Input {...p} />}
          </FormField>
          <FormField label="Note" optional>
            {(p) => <Input {...p} />}
          </FormField>
        </>
      ) : null}
    </WizardFrame>
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('WizardFrame', () => {
  it('stars required fields by default, as elsewhere', () => {
    render(<Harness fields />);
    expect(screen.queryByText('Optional')).toBeNull();
    expect(document.querySelector('[data-required-mark]')).not.toBeNull();
  });

  it('under convention="optional" marks Optional fields and stars nothing', () => {
    render(<Harness fields convention="optional" />);
    expect(screen.getByText('Optional')).toBeInTheDocument();
    expect(document.querySelector('[data-required-mark]')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveAttribute('aria-required', 'true');
  });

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

  it('leads with breadcrumbs and puts a state badge under the h1, as on PageHeader', () => {
    render(
      <Harness
        extra={{
          breadcrumbs: [{ label: 'Passes' }, { label: 'New' }],
          badge: <span data-testid="badge">Running</span>,
        }}
      />,
    );
    const trail = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(within(trail).getByText('Passes')).toBeInTheDocument();
    expect(within(trail).getByText('New')).toHaveAttribute('aria-current', 'page');
    const h1 = screen.getByRole('heading', { level: 1, name: 'New thing' });
    const badge = screen.getByTestId('badge');
    expect(h1.parentElement).toContainElement(badge);
    expect(h1.contains(badge)).toBe(false);
    expect(h1.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(trail.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows no breadcrumb trail when none is given', () => {
    render(<Harness />);
    expect(screen.queryByRole('navigation', { name: 'Breadcrumb' })).toBeNull();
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

  it('takes a staged model and its own bar', () => {
    const steps = [
      { id: 'a', title: 'First', state: 'current' as const },
      { id: 'b', title: 'Second', state: 'todo' as const },
    ];
    render(
      <WizardFrame
        title="Run"
        wizard={{
          steps,
          mode: 'create',
          index: 0,
          id: 'a',
          last: false,
          finishing: false,
          motion: { key: 0, direction: 1 },
          formError: undefined,
          go: () => undefined,
        }}
        bar={<button type="button">Stop</button>}
        onCancel={() => undefined}
      >
        <p>Working</p>
      </WizardFrame>,
    );
    expect(screen.getByText('Working')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  });
});
