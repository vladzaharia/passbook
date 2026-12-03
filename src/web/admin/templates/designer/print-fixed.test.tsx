import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PrintFixed } from './print-fixed.tsx';

const slot = (
  id: string,
  type: string,
  face: 'front' | 'back',
  bind: Record<string, unknown> | null,
  order: number,
) => {
  const locked = ['code', 'typed', 'credit', 'meta'].includes(type);
  return { id, type, face, bind, label: id, order, locked, hideable: !locked, editable: !locked };
};
const slots = [
  slot('title', 'text', 'front', { role: 'name' }, 0),
  slot('serial', 'typed', 'front', null, 1),
  slot('code', 'code', 'front', null, 2),
  slot('footer', 'credit', 'front', null, 3),
  slot('fixed', 'region', 'front', null, 4),
  slot('note', 'text', 'back', null, 0),
];

describe('fixed group', () => {
  it('locks the code, its typed copy and the footer with no controls', () => {
    render(<PrintFixed slots={slots} face="front" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getAllByRole('img', { name: 'Locked' })).toHaveLength(3);
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    expect(screen.queryByRole('switch', { name: 'Show code' })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Show footer' })).toBeNull();
    expect(screen.queryByText('fixed')).toBeNull();
  });

  it('lists only the slots of the face shown', () => {
    render(<PrintFixed slots={slots} face="back" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getByRole('switch', { name: 'Show note' })).toBeInTheDocument();
    expect(screen.queryByText('title')).toBeNull();
  });

  it('hides an optional slot through the switch', async () => {
    const onEdit = vi.fn();
    render(<PrintFixed slots={slots} face="front" edits={{}} onEdit={onEdit} />);
    await userEvent.setup().click(screen.getByRole('switch', { name: 'Show title' }));
    expect(onEdit).toHaveBeenCalledWith('title', { hide: true });
  });

  it('says so when the face has nothing fixed', () => {
    render(<PrintFixed slots={[]} face="front" edits={{}} onEdit={vi.fn()} />);
    expect(screen.getByText('Nothing fixed on this face.')).toBeInTheDocument();
  });
});
