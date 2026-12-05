import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Building2, Lock } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../lib/test-utils.tsx';
import { ChoiceGroup, type ChoiceSection } from './choice-group.tsx';

const sections: ChoiceSection<'a' | 'b' | 'c'>[] = [
  {
    label: 'Works in',
    options: [
      {
        value: 'a',
        label: 'Alpha',
        line: 'First',
        icon: Building2,
        tag: { icon: Lock, text: 'Locked in' },
      },
      { value: 'b', label: 'Beta' },
    ],
  },
  {
    options: [
      {
        value: 'c',
        label: 'Gamma',
        gate: { plan: { id: 'standard', name: 'Season Pass' }, href: '/plan', canManage: true },
      },
    ],
  },
];

const flat: ChoiceSection<'a' | 'b' | 'c'>[] = [{ options: sections.flatMap((s) => s.options) }];

describe('ChoiceGroup single', () => {
  it('is a named radio group with one tab stop and a gated option aria-disabled', async () => {
    const onChange = vi.fn();
    const { container } = render(
      <ChoiceGroup label="Pick" idPrefix="p" sections={flat} value="b" onChange={onChange} />,
    );
    expect(screen.getByRole('radiogroup', { name: 'Pick' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /Beta/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /Beta/ })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: /Alpha/ })).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('radio', { name: /Alpha/ })).toHaveAccessibleDescription('Locked in');
    await userEvent.click(screen.getByRole('radio', { name: /Alpha/ }));
    expect(onChange).toHaveBeenCalledWith('a');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('moves and picks with arrows, skipping the gated option', async () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup label="Pick" idPrefix="p" sections={sections} value="a" onChange={onChange} />,
    );
    screen.getByRole('radio', { name: /Alpha/ }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(onChange).toHaveBeenLastCalledWith('b');
    await userEvent.keyboard('{ArrowDown}');
    expect(onChange).toHaveBeenLastCalledWith('a');
  });

  it('commits on Enter and double click, not on the gated option', async () => {
    const onCommit = vi.fn();
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        sections={sections}
        value="a"
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    screen.getByRole('radio', { name: /Alpha/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    await userEvent.dblClick(screen.getByRole('radio', { name: /Beta/ }));
    expect(onCommit).toHaveBeenCalledTimes(2);
    onChange.mockClear();
    await userEvent.dblClick(screen.getByRole('radio', { name: /Gamma/ }));
    expect(onCommit).toHaveBeenCalledTimes(2);
    screen.getByRole('radio', { name: /Gamma/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(2);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows the plan on a gated option with an Upgrade link, only to those who can manage', () => {
    const { rerender } = render(
      <ChoiceGroup label="Pick" idPrefix="p" sections={sections} value="a" onChange={() => {}} />,
    );
    const gated = screen.getByRole('radio', { name: /Gamma/ });
    expect(gated).toHaveAttribute('aria-disabled', 'true');
    expect(gated).toHaveAccessibleDescription('Included from Season Pass');
    expect(screen.getByRole('link', { name: 'Upgrade' })).toHaveAttribute('href', '/plan');
    const first = sections[0];
    if (!first) throw new Error('fixture');
    rerender(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        value="a"
        onChange={() => {}}
        sections={[
          first,
          {
            options: [
              {
                value: 'c',
                label: 'Gamma',
                gate: {
                  plan: { id: 'standard', name: 'Season Pass' },
                  href: '/plan',
                  canManage: false,
                },
              },
            ],
          },
        ]}
      />,
    );
    expect(screen.queryByRole('link', { name: 'Upgrade' })).toBeNull();
  });

  it('marks the group invalid and shows the error under it', () => {
    render(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        sections={flat}
        value={undefined}
        onChange={() => {}}
        error="Choose one."
      />,
    );
    const group = screen.getByRole('radiogroup', { name: 'Pick' });
    expect(group).toHaveAttribute('aria-invalid', 'true');
    expect(group).toHaveAccessibleDescription('Choose one.');
    expect(screen.getByRole('alert')).toHaveTextContent('Choose one.');
  });

  it('renders tiles', () => {
    render(
      <ChoiceGroup
        layout="tiles"
        label="Pick"
        idPrefix="p"
        sections={sections}
        value="a"
        onChange={() => {}}
      />,
    );
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    const alpha = screen.getByRole('radio', { name: /Alpha/ });
    expect(alpha.querySelector('svg')).not.toBeNull();
    expect(alpha).toHaveTextContent('Alpha');
    expect(alpha).toHaveTextContent('First');
    expect(alpha.querySelector('.border-accent.bg-accent-subtle')).not.toBeNull();
    expect(alpha.querySelector('.rounded-full.bg-accent .wl-choice-pop')).not.toBeNull();
  });

  it('renders pills: icon and word, a check when chosen, disabled stays a disabled radio', async () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        layout="pills"
        columns={4}
        label="Pick"
        idPrefix="p"
        sections={[
          {
            options: [
              { value: 'a', label: 'Alpha', icon: Building2 },
              { value: 'b', label: 'Beta', icon: Lock },
              { value: 'c', label: 'Gamma', icon: Lock, disabled: true },
            ],
          },
        ]}
        value="a"
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('radiogroup', { name: 'Pick' })).toBeInTheDocument();
    const [alpha, beta, gamma] = screen.getAllByRole('radio');
    expect(alpha).toHaveAttribute('aria-checked', 'true');
    expect(alpha?.querySelector('svg.lucide-check')).not.toBeNull();
    expect(beta?.querySelector('svg.lucide-lock')).not.toBeNull();
    expect(gamma).toHaveAttribute('aria-disabled', 'true');
    expect(gamma).toHaveClass('opacity-60');
    await userEvent.click(gamma as HTMLElement);
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.click(beta as HTMLElement);
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('ties a section label to its options as a group, and the error line has an alert icon', () => {
    render(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        sections={sections}
        value="a"
        onChange={() => {}}
        error="Choose one."
      />,
    );
    expect(screen.getByRole('radiogroup', { name: 'Works in' })).toContainElement(
      screen.getByRole('radio', { name: /Alpha/ }),
    );
    expect(screen.getByRole('alert').querySelector('svg.size-3')).not.toBeNull();
  });

  it('makes each labelled section its own radiogroup and keeps arrows moving across them', async () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        sections={[
          { label: 'One', options: [{ value: 'a', label: 'Alpha' }] },
          { label: 'Two', options: [{ value: 'b', label: 'Beta' }] },
        ]}
        value="a"
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('radiogroup', { name: 'One' })).toContainElement(
      screen.getByRole('radio', { name: 'Alpha' }),
    );
    expect(screen.getByRole('radiogroup', { name: 'Two' })).toContainElement(
      screen.getByRole('radio', { name: 'Beta' }),
    );
    expect(screen.getByRole('group', { name: 'Pick' }).tagName).toBe('FIELDSET');
    screen.getByRole('radio', { name: 'Alpha' }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(onChange).toHaveBeenCalledWith('b');
  });

  it('describes every option by the error and a gated one by its reason too', () => {
    render(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        sections={sections}
        value={undefined}
        onChange={() => {}}
        error="Choose one."
      />,
    );
    const gated = screen.getByRole('radio', { name: /Gamma/ });
    expect(gated).toHaveAttribute('aria-disabled', 'true');
    expect(gated).toHaveAccessibleDescription('Included from Season Pass Choose one.');
    expect(screen.getByRole('radio', { name: /Beta/ })).toHaveAccessibleDescription('Choose one.');
  });

  it('commits on Enter', async () => {
    const onCommit = vi.fn();
    render(
      <ChoiceGroup
        label="Pick"
        idPrefix="p"
        sections={flat}
        value="b"
        onChange={() => {}}
        onCommit={onCommit}
      />,
    );
    screen.getByRole('radio', { name: /Beta/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledOnce();
  });

  it('marks a single choice with a dot and a multiple one with a tick', () => {
    const { rerender } = render(
      <ChoiceGroup label="Pick" idPrefix="p" sections={sections} value="a" onChange={() => {}} />,
    );
    const one = screen.getByRole('radio', { name: /Alpha/ });
    expect(one.querySelector('svg.wl-choice-pop')).toBeNull();
    expect(one.querySelector('span.wl-choice-pop')).not.toBeNull();
    rerender(
      <ChoiceGroup
        multiple
        label="Pick"
        idPrefix="p"
        sections={sections}
        value={['a']}
        onChange={() => {}}
      />,
    );
    expect(
      screen.getByRole('checkbox', { name: /Alpha/ }).querySelector('svg.wl-choice-pop'),
    ).not.toBeNull();
  });
});

describe('ChoiceGroup multiple', () => {
  it('toggles checkboxes and honours exclusive sets', async () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        multiple
        label="Pick"
        idPrefix="p"
        sections={flat}
        value={['a']}
        exclusive={[['a', 'b']]}
        onChange={onChange}
      />,
    );
    expect(screen.getByRole('group', { name: 'Pick' })).toBeTruthy();
    await userEvent.click(screen.getByRole('checkbox', { name: /Beta/ }));
    expect(onChange).toHaveBeenLastCalledWith(['b']);
    await userEvent.click(screen.getByRole('checkbox', { name: /Alpha/ }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});

describe('ChoiceGroup disabled option', () => {
  const opts: ChoiceSection<'keep' | 'replace'>[] = [
    {
      options: [
        { value: 'keep', label: 'Keep', tag: { text: 'Default' } },
        {
          value: 'replace',
          label: 'Replace',
          tag: { text: 'Hidden' },
          disabled: 'Checking the file',
        },
      ],
    },
  ];

  it('shows its reason in place of the tag, is aria-disabled and cannot be picked', async () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    render(
      <ChoiceGroup
        label="Existing tags"
        idPrefix="d"
        sections={opts}
        value="keep"
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    const off = screen.getByRole('radio', { name: /Replace/ });
    expect(off).toHaveAttribute('aria-disabled', 'true');
    expect(off).toHaveAccessibleDescription('Checking the file');
    expect(screen.queryByText('Hidden')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Upgrade' })).toBeNull();
    await userEvent.click(off);
    await userEvent.dblClick(off);
    expect(onChange).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
    screen.getByRole('radio', { name: /Keep/ }).focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: /Keep/ })).toHaveFocus();
  });

  it('keeps the tab stop on a checked disabled option, and the arrows move to an open one', async () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        label="Existing tags"
        idPrefix="t"
        sections={opts}
        value="replace"
        onChange={onChange}
      />,
    );
    const off = screen.getByRole('radio', { name: /Replace/ });
    expect(off).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: /Keep/ })).toHaveAttribute('tabindex', '-1');
    off.focus();
    await userEvent.keyboard('{Enter}');
    expect(onChange).not.toHaveBeenCalled();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('radio', { name: /Keep/ })).toHaveFocus();
    expect(onChange).toHaveBeenCalledWith('keep');
  });

  it('keeps one tab stop when every option is disabled', () => {
    const all = [{ options: opts[0]?.options.map((o) => ({ ...o, disabled: 'Busy' })) ?? [] }];
    render(
      <ChoiceGroup
        label="Tags"
        idPrefix="a"
        sections={all}
        value={undefined}
        onChange={() => {}}
      />,
    );
    expect(screen.getAllByRole('radio').filter((r) => r.tabIndex === 0)).toHaveLength(1);
  });

  it('cannot be toggled in a multiple group', async () => {
    const onChange = vi.fn();
    render(
      <ChoiceGroup
        multiple
        label="Pick"
        idPrefix="m"
        sections={opts}
        value={[]}
        onChange={onChange}
      />,
    );
    await userEvent.click(screen.getByRole('checkbox', { name: /Replace/ }));
    expect(onChange).not.toHaveBeenCalled();
  });
});
