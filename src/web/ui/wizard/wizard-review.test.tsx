import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Mail } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { WizardReview } from './wizard-review.tsx';

describe('WizardReview', () => {
  it('offers Edit only on sections the scope does not fix', () => {
    render(
      <WizardReview
        onEdit={() => undefined}
        sections={[
          {
            id: 'org',
            title: 'Organization',
            edit: false,
            items: [{ label: 'Org', value: 'Acme' }],
          },
          { id: 'name', title: 'Name', items: [{ label: 'Name', value: 'CI' }] },
        ]}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Edit organization' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit name' })).toBeInTheDocument();
  });

  it('draws rows with icon, title, line and meta, and items as compact facts, in one band', () => {
    render(
      <WizardReview
        onEdit={() => undefined}
        sections={[
          {
            id: 'a',
            title: 'Access',
            rows: [{ icon: Mail, title: 'Platform Admin', line: 'Everything', meta: 'New' }],
            items: [{ label: 'Name', value: 'CI' }],
          },
        ]}
      />,
    );
    const band = screen.getByRole('region', { name: 'Access' });
    expect(within(band).getByText('Platform Admin')).toBeInTheDocument();
    expect(within(band).getByText('Everything')).toBeInTheDocument();
    expect(within(band).getByText('New')).toBeInTheDocument();
    expect(within(band).getByText('Name')).toBeInTheDocument();
  });

  it('jumps to the step from the band Edit and shows consequences in a box', async () => {
    const onEdit = vi.fn();
    render(
      <WizardReview
        onEdit={onEdit}
        consequences={[{ icon: Mail, text: 'An email goes out.' }]}
        sections={[{ id: 'a', title: 'Person', items: [{ label: 'Name', value: 'Ada' }] }]}
      />,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Edit person' }));
    expect(onEdit).toHaveBeenCalledWith('a');
    expect(screen.getByText('An email goes out.').closest('div')?.className).toContain(
      'bg-accent-subtle',
    );
  });

  it('shows no consequences box when there are none', () => {
    const { container } = render(
      <WizardReview onEdit={() => undefined} sections={[{ id: 'a', title: 'A', rows: [] }]} />,
    );
    expect(container.querySelector('.bg-accent-subtle')).toBeNull();
  });
});
