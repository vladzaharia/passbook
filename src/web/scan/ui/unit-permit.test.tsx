import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { WedgeFieldsContext } from '../input/wedge-field.tsx';
import { WedgeFields } from '../input/wedge-source.ts';
import { UnitPermit } from './unit-permit.tsx';

it('reserves the typed ticket without appending a reader burst', async () => {
  const fields = new WedgeFields();
  const reserve = vi.fn(async () => true);
  const units = {
    state: async () => 'empty' as const,
    reserve,
    retry: async () => false,
    freeze: async () => false,
  };
  render(
    <WedgeFieldsContext.Provider value={fields}>
      <UnitPermit units={units} sync={vi.fn()} syncing={false} />
    </WedgeFieldsContext.Provider>,
  );
  const field = await screen.findByLabelText('Ticket ID');
  expect(fields.has(field)).toBe(true);
  fireEvent.change(field, { target: { value: 'seat-1reader-burst' } });
  act(() => fields.restore(field, 'seat-1'));
  expect(field).toHaveValue('seat-1');
  fireEvent.click(screen.getByRole('button', { name: 'Reserve for 5 minutes' }));
  await waitFor(() => expect(field).toHaveValue(''));
  expect(reserve).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ticketId: 'seat-1' }));
});
