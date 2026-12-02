import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { OrgPicker, type PickerGroup } from './org-picker.tsx';
import { PICKER_SEARCH_MIN, PickerMeta } from './org-picker-face.tsx';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);
Element.prototype.scrollIntoView ??= () => {};

function options(n: number, onSelect = vi.fn()) {
  return Array.from({ length: n }, (_, i) => ({
    key: `o${i}`,
    label: `Org ${i}`,
    icon: <span />,
    meta: <PickerMeta kind="Organization" mode="test" />,
    current: i === 0,
    onSelect,
  }));
}

function renderPicker(groups: PickerGroup[]) {
  return render(<OrgPicker name="Org 0" label="Scope" groups={groups} />);
}

const search = () => screen.getByPlaceholderText('Find an organization');

describe('OrgPicker', () => {
  it('checks the current row, shows kind and mode, and selects', async () => {
    const pick = vi.fn();
    const user = userEvent.setup();
    renderPicker([{ key: 'a', options: options(2, pick) }]);
    await user.click(screen.getByRole('combobox', { name: 'Scope: Org 0' }));
    const rows = screen.getAllByRole('option');
    expect(rows[0]).toHaveAttribute('aria-current', 'true');
    expect(rows[1]).not.toHaveAttribute('aria-current');
    expect(rows[0]?.querySelector('svg.opacity-100')).not.toBeNull();
    expect(rows[1]?.querySelector('svg.opacity-100')).toBeNull();
    expect(within(rows[1] as HTMLElement).getByText('Test')).toBeInTheDocument();
    await user.click(rows[1] as HTMLElement);
    expect(pick).toHaveBeenCalledOnce();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('shows search only from the threshold, on the same field', async () => {
    const user = userEvent.setup();
    const { unmount } = renderPicker([{ key: 'a', options: options(PICKER_SEARCH_MIN - 1) }]);
    await user.click(screen.getByRole('combobox', { name: 'Scope: Org 0' }));
    expect(search()).toHaveClass('sr-only');
    unmount();
    renderPicker([{ key: 'a', options: options(PICKER_SEARCH_MIN) }]);
    await user.click(screen.getByRole('combobox', { name: 'Scope: Org 0' }));
    expect(search()).not.toHaveClass('sr-only');
    await user.type(search(), 'Org 3');
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('moves with the arrows and picks with Enter', async () => {
    const pick = vi.fn();
    const user = userEvent.setup();
    renderPicker([{ key: 'a', options: options(3, pick) }]);
    await user.click(screen.getByRole('combobox', { name: 'Scope: Org 0' }));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(pick).toHaveBeenCalledOnce();
  });

  it('runs an action group and styles a destructive one', async () => {
    const act = vi.fn();
    const user = userEvent.setup();
    renderPicker([
      { key: 'a', options: options(1) },
      {
        key: 'x',
        heading: 'Danger',
        actions: [{ key: 'del', label: 'Delete', destructive: true, icon: <i />, onSelect: act }],
      },
    ]);
    await user.click(screen.getByRole('combobox', { name: 'Scope: Org 0' }));
    expect(screen.getByText('Danger')).toBeInTheDocument();
    const del = screen.getByRole('option', { name: 'Delete' });
    expect(del).toHaveClass('text-danger');
    await user.click(del);
    expect(act).toHaveBeenCalledOnce();
  });
});

describe('OrgPicker listbox', () => {
  it('holds no separator role between groups', async () => {
    renderPicker([
      { key: 'a', options: options(1) },
      { key: 'b', heading: 'More', options: options(1) },
    ]);
    await userEvent.setup().click(screen.getByRole('combobox', { name: 'Scope: Org 0' }));
    expect(within(screen.getByRole('listbox')).queryByRole('separator')).toBeNull();
  });
});
