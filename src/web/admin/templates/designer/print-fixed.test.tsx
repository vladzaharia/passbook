import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PrintFixed } from './print-fixed.tsx';

const slots = [
  { id: 'title', type: 'text', face: 'front' as const, bind: { role: 'name' }, editable: true },
  { id: 'serial', type: 'typed', face: 'front' as const, bind: null, editable: true },
  { id: 'code', type: 'code', face: 'front' as const, bind: null, editable: true },
  { id: 'footer', type: 'credit', face: 'front' as const, bind: null, editable: true },
  { id: 'fixed', type: 'region', face: 'front' as const, bind: null, editable: true },
  { id: 'note', type: 'text', face: 'back' as const, bind: null, editable: true },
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
