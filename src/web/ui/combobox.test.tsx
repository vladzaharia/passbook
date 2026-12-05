import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { Combobox, type ComboboxOption } from './combobox.tsx';

const ORGS: ComboboxOption[] = [
  { value: '1', label: 'Henrys', meta: 'Season Pass · 4 of 10 console users' },
  { value: '2', label: 'Acme', meta: 'Stub · 1 of 1 console users', full: true },
];

describe('Combobox', () => {
  it('shows the same down chevron as Select', () => {
    render(
      <Combobox
        aria-label="Action"
        options={[{ value: 'a', label: 'A' }]}
        value="a"
        onValueChange={() => {}}
      />,
    );
    const trigger = screen.getByRole('combobox');
    expect(trigger.querySelector('svg.lucide-chevron-down')).not.toBeNull();
    expect(trigger.querySelector('svg.lucide-chevrons-up-down')).toBeNull();
  });

  it('keeps the trigger one line, shows meta in the list, and searches the meta too', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<Combobox aria-label="Org" options={ORGS} value="1" onValueChange={onValueChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Org: Henrys' });
    expect(trigger).not.toHaveTextContent('Season Pass');
    await user.click(trigger);
    expect(screen.getByRole('option', { name: /Henrys/ })).toHaveTextContent('Season Pass');
    expect(screen.getByRole('option', { name: /Acme/ })).toHaveTextContent('Full');
    await user.keyboard('stub');
    expect(screen.queryByRole('option', { name: /Henrys/ })).toBeNull();
    await user.keyboard('{Enter}');
    expect(onValueChange).toHaveBeenCalledWith('2');
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
  });

  it('marks the current pick checked, apart from the highlight', async () => {
    const user = userEvent.setup();
    render(<Combobox aria-label="Org" options={ORGS} value="2" onValueChange={() => {}} />);
    await user.click(screen.getByRole('combobox'));
    expect(screen.getByRole('option', { name: /Acme/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('option', { name: /Henrys/ })).not.toHaveAttribute('aria-checked');
    expect(screen.getByRole('listbox')).not.toHaveAttribute('aria-multiselectable');
  });

  it('puts New last, whatever the search, with no "No results" beside it', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(
      <Combobox
        aria-label="Template"
        options={ORGS}
        onValueChange={() => {}}
        create={{ label: 'New template', onSelect: onCreate }}
      />,
    );
    await user.click(screen.getByRole('combobox', { name: 'Template: Select' }));
    await user.keyboard('zzz');
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['New template']);
    expect(screen.queryByText('No results')).toBeNull();
    await user.click(options[0] as HTMLElement);
    expect(onCreate).toHaveBeenCalledOnce();
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
  });

  it('toggles many, stays open, and checks each pick', async () => {
    const user = userEvent.setup();
    function Multi() {
      const [value, setValue] = useState<string[]>([]);
      return (
        <Combobox
          aria-label="Templates"
          multiple
          options={ORGS}
          value={value}
          onValueChange={setValue}
        />
      );
    }
    render(<Multi />);
    await user.click(screen.getByRole('combobox', { name: 'Templates: Select' }));
    expect(screen.getByRole('option', { name: /Henrys/ })).toHaveAttribute('aria-checked', 'false');
    await user.click(screen.getByRole('option', { name: /Henrys/ }));
    await user.click(screen.getByRole('option', { name: /Acme/ }));
    expect(screen.getByRole('combobox', { name: 'Templates: 2 selected' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('option', { name: /Henrys/ })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('option', { name: /Henrys/ }));
    expect(screen.getByRole('combobox', { name: 'Templates: Acme' })).toBeTruthy();
  });

  it('keeps the picked label when a server search drops it, and restarts the search on reopen', async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    function Server() {
      const [q, setQ] = useState('');
      const [value, setValue] = useState('1');
      const options = ORGS.filter((o) => o.label.toLowerCase().includes(q));
      return (
        <Combobox
          aria-label="Org"
          options={options}
          value={value}
          onValueChange={setValue}
          onSearch={(next) => {
            onSearch(next);
            setQ(next);
          }}
          loading={q === 'zz'}
        />
      );
    }
    render(<Server />);
    const trigger = screen.getByRole('combobox', { name: 'Org: Henrys' });
    await user.click(trigger);
    expect(onSearch).toHaveBeenLastCalledWith('');
    expect(screen.getByRole('status')).toHaveTextContent('');
    await user.keyboard('zz');
    expect(screen.getByRole('status')).toHaveTextContent('Searching');
    expect(screen.queryByRole('option')).toBeNull();
    expect(trigger).toHaveAccessibleName('Org: Henrys');
    await user.keyboard('{Escape}');
    await user.click(trigger);
    expect(onSearch).toHaveBeenLastCalledWith('');
    expect(screen.getAllByRole('option')).toHaveLength(2);
  });
});
