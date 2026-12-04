import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { RichPicker, type RichPickerOption } from './rich-picker.tsx';

const ORGS: RichPickerOption[] = [
  { value: '1', label: 'Henrys', meta: 'Season Pass · 4 of 10 console users' },
  { value: '2', label: 'Acme', meta: 'Stub · 1 of 1 console users', full: true },
];

describe('RichPicker', () => {
  it('shows the pick with its meta line, and searches the meta too', async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(<RichPicker aria-label="Org" options={ORGS} value="1" onValueChange={onValueChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Org: Henrys' });
    expect(trigger).toHaveTextContent('Season Pass · 4 of 10 console users');
    await user.click(trigger);
    expect(screen.getByRole('option', { name: /Acme/ })).toHaveTextContent('Full');
    await user.keyboard('stub');
    expect(screen.queryByRole('option', { name: /Henrys/ })).toBeNull();
    await user.keyboard('{Enter}');
    expect(onValueChange).toHaveBeenCalledWith('2');
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
  });

  it('puts New last, whatever the search, and closes before it runs', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn();
    render(
      <RichPicker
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
    await user.click(options[0] as HTMLElement);
    expect(onCreate).toHaveBeenCalledOnce();
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-expanded', 'false');
  });

  it('toggles many and stays open', async () => {
    const user = userEvent.setup();
    function Multi() {
      const [value, setValue] = useState<string[]>([]);
      return (
        <RichPicker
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
    await user.click(screen.getByRole('option', { name: /Henrys/ }));
    await user.click(screen.getByRole('option', { name: /Acme/ }));
    expect(screen.getByRole('combobox', { name: 'Templates: 2 selected' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await user.click(screen.getByRole('option', { name: /Henrys/ }));
    expect(screen.getByRole('combobox', { name: 'Templates: Acme' })).toBeTruthy();
  });
});
