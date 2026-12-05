import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../../lib/test-utils.tsx';

const mutateAsync = vi.fn(async () => ({ ok: true }));
vi.mock('../api.ts', () => ({
  usePassActions: () => ({ resetPersonalization: { mutateAsync, isPending: false } }),
}));

import { ResetPersonalization } from './reset-personalization.tsx';

describe('ResetPersonalization', () => {
  it('asks first, then resets once', async () => {
    render(<ResetPersonalization passId="p1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset personalization' }));
    expect(mutateAsync).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1));
  });
});
