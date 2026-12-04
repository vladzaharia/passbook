import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setViewport } from '../webhook-setup/test-support.test-support.tsx';
import { CheckRow } from './check-row.tsx';
import { type InstructionStep, Instructions } from './instructions.tsx';

afterEach(() => {
  localStorage.clear();
  setViewport(1440);
  vi.restoreAllMocks();
});

// 3:42 PM in Los Angeles.
const AT = Date.UTC(2026, 11, 3, 23, 42);

const STEPS: InstructionStep[] = [
  {
    id: 'store',
    title: 'Store the key',
    where: 'On your server',
    parts: [
      { t: 'copy', label: 'Key name', value: 'PASSBOOK_API_KEY' },
      { t: 'copy', label: 'Key', value: 'pbk_live_secret', secret: true },
      { t: 'text', text: 'Add it to your **secret store**.' },
    ],
  },
  {
    id: 'call',
    title: 'Make a test call',
    where: 'On your server',
    parts: [
      { t: 'command', label: 'Test call', code: 'curl https://passbook.mobile/api/v1/passes' },
      { t: 'link', label: 'Open the API docs', href: 'https://passbook.mobile/docs' },
    ],
  },
  {
    id: 'wait',
    title: 'Wait for it here',
    where: 'In PassBook',
    parts: [{ t: 'node', node: <p>Custom node</p> }],
    check: { state: 'waiting', label: 'Waiting for the first call' },
  },
];

const list = () => screen.getByRole('list', { name: 'Set up the key' });

describe('Instructions', () => {
  it('numbers the steps in an ordered list, with a where-chip and every kind of part', () => {
    render(<Instructions label="Set up the key" steps={STEPS} />);
    const items = within(list()).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(list().tagName).toBe('OL');
    expect(screen.getByRole('heading', { name: 'Store the key' })).toBeInTheDocument();
    expect(screen.getAllByText('On your server')).toHaveLength(2);
    expect(screen.getByText('In PassBook')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Key name' })).toHaveValue('PASSBOOK_API_KEY');
    expect(screen.getByRole('button', { name: 'Copy key name' })).toBeVisible();
    expect(screen.queryByText('pbk_live_secret')).toBeNull();
    expect(screen.getByText('secret store', { selector: 'strong' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Test call' })).toHaveTextContent('curl');
    expect(screen.getByRole('link', { name: /Open the API docs/ })).toHaveAttribute(
      'href',
      'https://passbook.mobile/docs',
    );
    expect(screen.getByText('Custom node')).toBeInTheDocument();
  });

  it('gives a step with a check no Done box, and ticks it when the check passes', () => {
    const { rerender } = render(<Instructions label="Set up the key" steps={STEPS} />);
    expect(screen.getAllByRole('checkbox', { name: 'Done' })).toHaveLength(2);
    expect(screen.getByText('Waiting for the first call')).toBeInTheDocument();
    const passed = STEPS.map((s) =>
      s.check ? { ...s, check: { state: 'ok' as const, label: 'Call seen', at: AT } } : s,
    );
    rerender(<Instructions label="Set up the key" steps={passed} />);
    expect(
      screen.getByRole('heading', { name: /Wait for it here\s?\(done\)/ }),
    ).toBeInTheDocument();
    expect(screen.getByText('3:42 PM')).toBeInTheDocument();
  });

  it('remembers Done ticks per key, and still ticks without storage', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <Instructions label="Set up the key" steps={STEPS} storageKey="k" />,
    );
    await user.click(screen.getAllByRole('checkbox', { name: 'Done' })[0] as HTMLElement);
    expect(JSON.parse(localStorage.getItem('k') ?? '[]')).toEqual(['store']);
    unmount();
    render(<Instructions label="Set up the key" steps={STEPS} storageKey="k" />);
    expect(screen.getAllByRole('checkbox', { name: 'Done' })[0]).toBeChecked();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    await user.click(screen.getAllByRole('checkbox', { name: 'Done' })[1] as HTMLElement);
    expect(screen.getAllByRole('checkbox', { name: 'Done' })[1]).toBeChecked();
  });

  it('renders when storage cannot be read', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    render(<Instructions label="Set up the key" steps={STEPS} storageKey="k" />);
    expect(screen.getAllByRole('checkbox', { name: 'Done' })[0]).not.toBeChecked();
  });

  it('stays flat on a desktop: every step open, no accordion', () => {
    render(<Instructions label="Set up the key" steps={STEPS} />);
    expect(within(list()).queryAllByRole('button', { expanded: true })).toHaveLength(0);
    expect(within(list()).queryAllByRole('button', { expanded: false })).toHaveLength(0);
    expect(within(list()).getAllByRole('heading')).toHaveLength(3);
    expect(screen.getByText('Custom node')).toBeVisible();
  });

  it('masks a secret copy part, naming Copy by copyLabel or in sentence case', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Instructions
        label="Set up the key"
        steps={[
          ...STEPS.slice(0, 1),
          {
            id: 'sign',
            title: 'Store the signing secret',
            parts: [
              { t: 'copy', label: 'Secret', value: 'whsec_1', secret: true, copyLabel: 'Copy it' },
            ],
          },
        ]}
      />,
    );
    expect(container.innerHTML).not.toContain('pbk_live_secret');
    expect(screen.getByRole('button', { name: 'Copy key' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy it' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reveal Key' }));
    expect(screen.getByText('pbk_live_secret')).toBeInTheDocument();
  });

  it('moves focus to the next header when a tick folds the focused step on a phone', async () => {
    setViewport(390);
    const user = userEvent.setup();
    render(<Instructions label="Set up the key" steps={STEPS} />);
    await user.click(screen.getByRole('checkbox', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Make a test call/ })).toHaveFocus();
  });

  it('moves focus on when a passing check folds the focused step', () => {
    setViewport(390);
    const steps: InstructionStep[] = [
      {
        id: 'pair',
        title: 'Pair the device',
        parts: [{ t: 'copy', label: 'Code', value: 'K7M4Q' }],
        check: { state: 'waiting', label: 'Waiting for the device' },
      },
      STEPS[1] as InstructionStep,
    ];
    const { rerender } = render(<Instructions label="Set up the key" steps={steps} />);
    screen.getByRole('button', { name: 'Copy code' }).focus();
    const paired = { state: 'ok' as const, label: 'Paired', at: AT };
    rerender(
      <Instructions
        label="Set up the key"
        steps={[{ ...(steps[0] as InstructionStep), check: paired }, STEPS[1] as InstructionStep]}
      />,
    );
    expect(screen.getByRole('button', { name: /Make a test call/ })).toHaveFocus();
  });

  it('keeps the last step open once every step is done', () => {
    setViewport(390);
    localStorage.setItem('k', JSON.stringify(['store', 'call']));
    const passed = STEPS.map((s) =>
      s.check ? { ...s, check: { state: 'ok' as const, label: 'Call seen', at: AT } } : s,
    );
    render(<Instructions label="Set up the key" steps={passed} storageKey="k" />);
    expect(screen.getByRole('button', { name: /Wait for it here/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('button', { name: /Store the key/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('is an accordion on a phone: one step open, and ticking opens the next', async () => {
    setViewport(390);
    const user = userEvent.setup();
    render(<Instructions label="Set up the key" steps={STEPS} />);
    const heads = within(list())
      .getAllByRole('button', { expanded: false })
      .concat(within(list()).getAllByRole('button', { expanded: true }));
    expect(heads).toHaveLength(3);
    expect(screen.getByRole('button', { name: /Store the key/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await user.click(screen.getByRole('checkbox', { name: 'Done' }));
    expect(screen.getByRole('button', { name: /Store the key/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('button', { name: /Make a test call/ })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await user.click(screen.getByRole('button', { name: /Wait for it here/ }));
    expect(screen.getByRole('button', { name: /Make a test call/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });
});

describe('CheckRow', () => {
  it('reads waiting, passed with its time, and failed with what to do and Retry', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = render(<CheckRow state="waiting" label="Waiting for the device" />);
    expect(screen.getByRole('status').closest('[data-state]')).toHaveAttribute(
      'data-state',
      'waiting',
    );
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the device');
    rerender(<CheckRow state="ok" label="Paired" at={AT} zone="America/New_York" />);
    expect(screen.getByRole('status')).toHaveTextContent('Paired · 6:42 PM');
    rerender(
      <CheckRow
        state="failed"
        label="Wrong password."
        detail="Check it and try again."
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Wrong password. Check it and try again.');
    expect(screen.getByRole('status')).not.toContainElement(
      screen.getByRole('button', { name: 'Retry' }),
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('draws a live check in place of the row', () => {
    render(<CheckRow state="idle" label="Unused" live={<p>Listening</p>} />);
    expect(screen.getByText('Listening')).toBeInTheDocument();
    expect(screen.queryByText('Unused')).toBeNull();
  });
});
