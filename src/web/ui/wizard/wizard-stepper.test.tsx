import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../../lib/test-utils.tsx';
import { StepList, StepMarker } from '../step-marker.tsx';
import { WizardStepper } from './wizard-stepper.tsx';
import type { WizardModel, WizardStepState } from './wizard-types.ts';

function model(states: WizardStepState[], over: Partial<WizardModel> = {}): WizardModel {
  const steps = states.map((state, i) => ({
    id: `s${i}`,
    title: `Step ${i + 1}`,
    summary: state === 'done' ? `chose ${i + 1}` : undefined,
    skip: state === 'skipped',
    state,
  }));
  return {
    steps,
    mode: 'create',
    index: Math.max(0, states.indexOf('current')),
    go: vi.fn(),
    ...over,
  } as unknown as WizardModel;
}

describe('WizardStepper compact edit header', () => {
  it('lists every step with its state and jumps on select', async () => {
    const user = userEvent.setup();
    const wizard = model(['current', 'invalid', 'skipped', 'done'], { mode: 'edit' });
    render(<WizardStepper wizard={wizard} />);
    await user.click(screen.getByRole('button', { name: 'Go to step' }));
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('Step 1'),
      expect.stringContaining('Needs attention'),
      expect.stringContaining('Skipped'),
      expect.stringContaining('Done'),
    ]);
    expect(items[2]).toHaveAttribute('aria-disabled', 'true');
    await user.click(items[3] as HTMLElement);
    expect(wizard.go).toHaveBeenCalledWith('s3');
  });

  it('stays plain text in create mode', () => {
    render(<WizardStepper wizard={model(['current', 'todo'])} />);
    expect(screen.queryByRole('button', { name: 'Go to step' })).toBeNull();
  });
});

describe('WizardStepper accessible names', () => {
  it('names a done step by its title and summary, so the name starts with the visible text', async () => {
    const { container } = render(<WizardStepper wizard={model(['done', 'current'])} />);
    expect(screen.getByRole('button', { name: 'Step 1 chose 1' })).toBeInTheDocument();
    expect((await axe(container)).violations).toEqual([]);
  });
});

describe('WizardStepper', () => {
  it('names done steps by title, describes them by what was chosen, and jumps on press', async () => {
    const user = userEvent.setup();
    const wizard = model(['done', 'current', 'todo']);
    render(<WizardStepper wizard={wizard} />);
    const done = screen.getByRole('button', { name: /^Step 1/ });
    expect(done).toHaveAccessibleName('Step 1 chose 1');
    await user.click(done);
    expect(wizard.go).toHaveBeenCalledWith('s0');
    const current = screen
      .getByText('Step 2', { selector: 'span.text-sm' })
      .closest('[aria-current]');
    expect(current).toHaveAttribute('aria-current', 'step');
    expect(screen.queryByRole('button', { name: 'Step 3' })).toBeNull();
  });

  it('marks an invalid step with words and a button, and a skipped one with a dash and no button', () => {
    render(<WizardStepper wizard={model(['done', 'invalid', 'skipped', 'current'])} />);
    expect(screen.getByRole('button', { name: 'Step 2' })).toHaveAccessibleDescription(
      'needs attention',
    );
    expect(screen.queryByRole('button', { name: 'Step 3' })).toBeNull();
    const rail = screen.getByRole('navigation', { name: 'Steps' }).querySelector('ol');
    expect(rail?.querySelectorAll('[data-state="skipped"]')[0]).toHaveTextContent('–');
    expect(rail?.querySelectorAll('[data-state="invalid"]')[0]).toHaveTextContent('!');
    expect(within(rail as HTMLElement).getByText('skipped')).toHaveClass('sr-only');
    expect(rail?.querySelector('.line-through')).toBeNull();
  });

  it("shows Not needed, or the wizard's skipSummary, muted under a skipped step", () => {
    const wizard = model(['done', 'skipped', 'skipped', 'current']);
    wizard.steps = wizard.steps.map((s, i) =>
      i === 2 ? { ...s, skipSummary: 'All organizations' } : s,
    );
    render(<WizardStepper wizard={wizard} />);
    expect(screen.getByText('Not needed')).toHaveClass('text-fg-muted');
    expect(screen.getByText('All organizations')).toHaveClass('text-fg-muted');
  });

  it("shows an invalid step's summary in danger and none when it has no value", () => {
    const wizard = model(['invalid', 'invalid', 'current']);
    wizard.steps = wizard.steps.map((s, i) => (i === 0 ? { ...s, summary: 'Console' } : s));
    render(<WizardStepper wizard={wizard} />);
    expect(screen.getByText('Console')).toHaveClass('text-danger');
    expect(screen.getByRole('button', { name: 'Step 2' })).toBeInTheDocument();
  });

  it('marks only the current step with aria-current', () => {
    render(<WizardStepper wizard={model(['done', 'current', 'todo'])} />);
    const rail = screen.getByRole('navigation', { name: 'Steps' }).querySelector('ol');
    const marked = rail?.querySelectorAll('[aria-current="step"]') ?? [];
    expect(marked).toHaveLength(1);
    expect(marked[0]).toHaveTextContent('Step 2');
  });

  it('counts only steps that are not skipped in the compact header', () => {
    render(<WizardStepper wizard={model(['done', 'skipped', 'current', 'todo'])} />);
    expect(screen.getByText(/Step 2 of 3/)).toBeInTheDocument();
  });

  it('lets every other step through in edit mode', async () => {
    const wizard = model(['current', 'todo', 'todo'], { mode: 'edit' });
    render(<WizardStepper wizard={wizard} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Step 3' }));
    expect(wizard.go).toHaveBeenCalledWith('s2');
  });
});

describe('WizardStepper pop', () => {
  it('pops only a step that became done after mounting, and not one done from the start', () => {
    const { container, rerender } = render(
      <WizardStepper wizard={model(['done', 'current', 'todo'])} />,
    );
    expect(container.querySelector('.wl-step-done')).toBeNull();
    rerender(<WizardStepper wizard={model(['done', 'done', 'current'])} />);
    expect(container.querySelectorAll('.wl-step-done')).toHaveLength(1);
    rerender(<WizardStepper wizard={model(['done', 'done', 'current'])} />);
    expect(container.querySelectorAll('.wl-step-done')).toHaveLength(1);
  });

  it('starts an edit rail with every step done and nothing popping', () => {
    const { container } = render(
      <WizardStepper wizard={model(['current', 'done', 'done'], { mode: 'edit' })} />,
    );
    expect(container.querySelector('.wl-step-done')).toBeNull();
  });

  it('shows hover on the title through the button group, not a descendant selector', () => {
    render(<WizardStepper wizard={model(['done', 'current'])} />);
    const button = screen.getByRole('button', { name: /^Step 1/ });
    expect(button.className).toContain('group');
    expect(button.innerHTML).toContain('group-hover:text-fg-strong');
  });
});

describe('StepMarker and StepList', () => {
  it('keeps the tick on its own size and colour at every size', () => {
    for (const size of ['sm', 'md', 'lg'] as const) {
      const { container } = render(<StepMarker state="done" n={1} size={size} />);
      expect(container.querySelector('svg')).toHaveClass('!text-current');
    }
  });

  it('says in words what a marker cannot', () => {
    render(
      <StepList
        label="Setup"
        items={[
          { id: 'a', label: 'One', state: 'invalid' },
          { id: 'b', label: 'Two', state: 'working' },
          { id: 'c', label: 'Three', state: 'current' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Setup' });
    expect(within(list).getByText('One')).toHaveTextContent('(needs attention)');
    expect(within(list).getByText('Two')).toHaveTextContent('(in progress)');
    expect(within(list).getByText('Three')).toHaveTextContent('(current)');
  });

  it('sizes the spinner with the marker', () => {
    const { container } = render(<StepMarker state="working" n={1} size="lg" />);
    expect(container.querySelector('svg')).toHaveClass('!size-4');
  });

  it('pops and draws only when fresh', () => {
    const { container, rerender } = render(<StepMarker state="done" n={1} />);
    expect(container.querySelector('.wl-step-done')).toBeNull();
    rerender(<StepMarker state="done" n={1} fresh />);
    expect(container.querySelector('.wl-step-done svg.wl-tick')).not.toBeNull();
  });

  it('lists progress with state in words', () => {
    render(
      <StepList
        label="Setup"
        items={[
          { id: 'a', label: 'Sent', state: 'done' },
          { id: 'b', label: 'On screen', state: 'working' },
          { id: 'c', label: 'Tag read', state: 'todo' },
        ]}
      />,
    );
    const list = screen.getByRole('list', { name: 'Setup' });
    expect(within(list).getByText('Sent')).toHaveTextContent('(done)');
    expect(list.querySelector('[aria-current="step"]')).toHaveTextContent('On screen');
  });
});

describe('WizardStepper step groups and locks', () => {
  const grouped = (over: Partial<WizardModel> = {}) => {
    const wizard = model(['done', 'done', 'current', 'todo'], over);
    const groups = ['In PassBook', 'In PassBook', 'In Shopify', 'In Shopify'];
    wizard.steps = wizard.steps.map((s, i) => ({ ...s, group: groups[i] }));
    return wizard;
  };

  it('puts each run of steps in a labelled group and leaves an ungrouped rail flat', () => {
    const { container, rerender } = render(<WizardStepper wizard={grouped()} />);
    const first = screen.getByRole('group', { name: 'In PassBook' });
    expect(within(first).getAllByRole('button')).toHaveLength(2);
    expect(
      within(screen.getByRole('group', { name: 'In Shopify' })).getByText('Step 3'),
    ).toBeTruthy();
    rerender(<WizardStepper wizard={model(['done', 'current'])} />);
    expect(container.querySelector('[role="group"]')).toBeNull();
  });

  it('names the group above the compact line', () => {
    render(<WizardStepper wizard={grouped()} />);
    const line = screen.getByText(/Step 3 of 4/);
    expect(line.previousElementSibling).toHaveTextContent('In Shopify');
  });

  it('shows a locked step as done and locked, with the reason, and no button', () => {
    const wizard = grouped({ lockedReason: 'Change this on the connection.' });
    wizard.steps = wizard.steps.map((s, i) => (i < 2 ? { ...s, locked: true } : s));
    render(<WizardStepper wizard={wizard} />);
    expect(screen.queryByRole('button', { name: /^Step 1/ })).toBeNull();
    expect(screen.getAllByText(/done, locked\. Change this on the connection\./)).toHaveLength(2);
  });

  it('passes axe with groups and locks', async () => {
    const wizard = grouped({ lockedReason: 'Change this on the connection.' });
    wizard.steps = wizard.steps.map((s, i) => (i < 2 ? { ...s, locked: true } : s));
    const { container } = render(<WizardStepper wizard={wizard} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});
