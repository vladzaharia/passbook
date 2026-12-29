import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { DocumentRequest } from './document-request.tsx';

installDomShims();

describe('DocumentRequest', () => {
  it('requests only selected fields and the owner-entered date', async () => {
    const user = userEvent.setup();
    const save = vi.fn().mockResolvedValue(undefined);
    render(<DocumentRequest close={() => {}} save={save} correction={null} />);
    expect(screen.getByRole('checkbox', { name: 'Full name' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Address' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Mailing address' })).not.toBeChecked();
    await user.click(screen.getByRole('checkbox', { name: 'Full name' }));
    await user.click(screen.getByRole('checkbox', { name: 'Mailing address' }));
    await user.type(screen.getByLabelText('Date of birth (optional)'), '1990-02-03');
    await user.click(screen.getByRole('button', { name: 'Request update' }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        importFields: ['full_name', 'mailing_address'],
        birthDate: '1990-02-03',
      }),
    );
  });

  it('requires an ID field even when a date is entered', async () => {
    const user = userEvent.setup();
    const save = vi.fn();
    render(<DocumentRequest close={() => {}} save={save} correction={null} />);
    await user.type(screen.getByLabelText('Date of birth (optional)'), '1990-02-03');
    await user.click(screen.getByRole('button', { name: 'Request update' }));
    expect(save).not.toHaveBeenCalled();
  });

  it('shows the actual scope of the latest approved request', () => {
    render(
      <DocumentRequest
        close={() => {}}
        save={vi.fn()}
        correction={{
          caseId: 'case-1',
          state: 'approved',
          fields: ['address'],
          createdAt: 1,
          expiresAt: 2,
        }}
      />,
    );
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.getByText('case-1')).toBeInTheDocument();
    expect(screen.getAllByText('Address')).toHaveLength(2);
  });
});
