import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PrintFixed } from './print-fixed.tsx';

const LABELS: Record<string, string> = {
  title: 'Title',
  serial: 'Pass code',
  code: 'Door code',
  footer: 'Footer',
};
const slot = (
  id: string,
  type: string,
  face: 'front' | 'back',
  bind: Record<string, unknown> | null,
  order: number,
) => {
  const locked = ['code', 'typed', 'credit', 'meta'].includes(type);
  return {
    id,
    type,
    face,
    bind,
    label: LABELS[id] ?? id,
    order,
    locked,
    hideable: !locked,
    editable: !locked,
  };
};
const slots = [
  slot('title', 'text', 'front', { role: 'name' }, 0),
  slot('serial', 'typed', 'front', null, 1),
  slot('code', 'code', 'front', null, 2),
  slot('footer', 'credit', 'front', null, 3),
  slot('note', 'text', 'back', null, 0),
];

describe('fixed group', () => {
  it('locks the code, its typed copy and the footer with no controls', () => {
    render(<PrintFixed slots={slots} face="front" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getAllByRole('img', { name: 'Locked' })).toHaveLength(3);
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    expect(screen.queryByRole('switch', { name: 'Show Door code' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Show Footer' })).toBeNull();
  });

  it('shows API labels in reading order, not ids', () => {
    const shuffled = [slots[3], slots[0], slots[2], slots[1]] as typeof slots;
    render(<PrintFixed slots={shuffled} face="front" edits={{}} onEdit={vi.fn()} />);
    const names = screen
      .getAllByText(/^(Title|Pass code|Door code|Footer)$/)
      .map((n) => n.textContent);
    expect(names).toEqual(['Title', 'Pass code', 'Door code', 'Footer']);
  });

  it('follows the API flags, not the slot type', () => {
    const odd = {
      ...slot('x', 'text', 'front', null, 0),
      hideable: false,
      editable: false,
      locked: true,
    };
    render(<PrintFixed slots={[odd]} face="front" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getByRole('img', { name: 'Locked' })).toBeInTheDocument();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('says why the switches are off at the edit cap', () => {
    const edits = Object.fromEntries(
      Array.from({ length: 16 }, (_, i) => [`s${i}`, { hide: true as const }]),
    );
    const many = Array.from({ length: 16 }, (_, i) => slot(`s${i}`, 'text', 'front', null, i));
    render(
      <PrintFixed
        slots={[...many, slot('t', 'text', 'front', null, 20)]}
        face="front"
        edits={edits}
        onEdit={vi.fn()}
      />,
    );
    expect(screen.getByText(/Edit limit reached/)).toBeInTheDocument();
  });

  it('lists only the slots of the face shown', () => {
    render(<PrintFixed slots={slots} face="back" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getByRole('switch', { name: 'Show note' })).toBeInTheDocument();
    expect(screen.queryByText('title')).toBeNull();
  });

  it('hides an optional slot through the switch', async () => {
    const onEdit = vi.fn();
    render(<PrintFixed slots={slots} face="front" edits={{}} onEdit={onEdit} />);
    await userEvent.setup().click(screen.getByRole('switch', { name: 'Show Title' }));
    expect(onEdit).toHaveBeenCalledWith('title', { hide: true });
  });

  it('says so when the face has nothing fixed', () => {
    render(<PrintFixed slots={[]} face="front" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getByText('Nothing fixed on this face.')).toBeInTheDocument();
  });
});
