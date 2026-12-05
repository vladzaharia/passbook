import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomShims, json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { PrintCustomise } from './print-customise.tsx';
import { printLook } from './print-look.ts';

beforeAll(installDomShims);

const ROUTES = { '/api/v1/orgs/o1/print-designs': () => json({ designs: [], total: 0 }) };

function mount(over: { size?: 'letter' | 'cr80'; onSize?: () => void; onEdit?: () => void } = {}) {
  const size = over.size ?? 'letter';
  renderTags(
    <PrintCustomise
      open
      onOpenChange={vi.fn()}
      orgId="o1"
      templateId="t1"
      size={size}
      paper={{}}
      manifest={{}}
      passJson={null}
      look={printLook({}, null, null)}
      card={size === 'cr80'}
      onEdit={over.onEdit ?? vi.fn()}
      onSize={over.onSize ?? vi.fn()}
    />,
    ROUTES,
  );
}

describe('choose design wizard, size step', () => {
  it('lists sizes as rows with Letter the default, and no faces for paper', async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Size and faces' })).toBeInTheDocument();
    const [on] = screen.getAllByRole('radio', { checked: true });
    expect(on).toHaveTextContent(/^Letter\s*8\.5/);
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /^Legal/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Front only/ })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('picks a size and, for a card, its faces', async () => {
    const user = userEvent.setup();
    const onSize = vi.fn();
    const onEdit = vi.fn();
    mount({ size: 'cr80', onSize, onEdit });
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('radio', { name: /^Legal/ }));
    expect(onSize).toHaveBeenCalledWith('legal');
    await user.click(screen.getByRole('radio', { name: /Front only/ }));
    expect(onEdit).toHaveBeenCalledWith({ faces: 'front' });
  });

  it('ends in a review that says what applying does', async () => {
    const user = userEvent.setup();
    mount();
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Check and apply' })).toBeInTheDocument();
    expect(screen.getByText('Used for prints once you save a version.')).toBeInTheDocument();
  });
});
