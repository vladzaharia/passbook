import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { resolvePaper } from '@/passkit/template/paper.ts';
import { installDomShims } from '@/web/lib/test-utils.tsx';
import { PrintBasics, PrintTexts } from './print-more.tsx';

const saved = (p: Record<string, unknown>) =>
  resolvePaper({ schema: 1, size: 'a4', barcode: 'qr', ...p } as never);

beforeAll(installDomShims);

describe('print basics', () => {
  it('offers a home sheet for card sizes only, and Code 128 only where it fits', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<PrintBasics saved={saved({ size: 'cr80p' })} kind="admission" onEdit={onEdit} />);
    expect(screen.getByRole('radio', { name: 'Code 128' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'QR' })).toBeChecked();
    await user.click(screen.getByRole('combobox', { name: /Holder sheet/ }));
    await user.click(await screen.findByRole('option', { name: /^A4/ }));
    expect(onEdit).toHaveBeenLastCalledWith({ sheet: 'a4' });
  });

  it('shows QR when a saved Code 128 meets a size that refuses it, and offers Code 128 on Letter', () => {
    const refusing = { ...saved({ size: 'half' }), barcode: 'code128' } as never;
    const { unmount } = render(<PrintBasics saved={refusing} kind="coupon" onEdit={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'QR' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Code 128' })).toBeDisabled();
    unmount();
    render(
      <PrintBasics
        saved={saved({ size: 'letter', barcode: 'code128' })}
        kind="admission"
        onEdit={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: 'Code 128' })).toBeEnabled();
  });

  it('edits barcode, holder, buddy and fold marks', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<PrintBasics saved={saved({})} kind="admission" onEdit={onEdit} />);
    await user.click(screen.getByRole('radio', { name: 'Code 128' }));
    expect(onEdit).toHaveBeenLastCalledWith({ barcode: 'code128' });
    await user.click(screen.getByRole('checkbox', { name: 'Holders can print' }));
    expect(onEdit).toHaveBeenLastCalledWith({ holder: false, effectiveKind: 'admission' });
    await user.click(screen.getByRole('switch', { name: 'PassBook buddy' }));
    expect(onEdit).toHaveBeenLastCalledWith({ buddy: true });
    await user.click(screen.getByRole('checkbox', { name: 'Fold marks' }));
    expect(onEdit).toHaveBeenLastCalledWith({ fold: false });
  });

  it('shows an ID kind as staff-only and writes holder true when ticked', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<PrintBasics saved={saved({ kind: 'badge' })} kind="badge" onEdit={onEdit} />);
    const box = screen.getByRole('checkbox', { name: 'Holders can print' });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(onEdit).toHaveBeenLastCalledWith({ holder: true, effectiveKind: 'badge' });
  });

  it('writes the fields list on blur', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    render(<PrintTexts saved={saved({})} onEdit={onEdit} />);
    await user.type(screen.getByRole('textbox', { name: 'Fields' }), 'seat, row');
    await user.tab();
    expect(onEdit).toHaveBeenLastCalledWith({ fields: ['seat', 'row'] });
  });

  it('writes terms and bring on Enter, and on unmount', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const { unmount } = render(<PrintTexts saved={saved({})} onEdit={onEdit} />);
    await user.type(screen.getByRole('textbox', { name: 'Terms' }), 'No refunds{Enter}');
    expect(onEdit).toHaveBeenLastCalledWith({ terms: 'No refunds' });
    await user.type(screen.getByRole('textbox', { name: 'Bring' }), 'ID; ticket');
    unmount();
    expect(onEdit).toHaveBeenLastCalledWith({ bring: 'ID\nticket' });
  });
});

describe('holder sheet', () => {
  it('shows a saved Letter sheet as Letter, and offers none to a slip that cannot clear the margin', () => {
    const { unmount } = render(
      <PrintBasics
        saved={saved({ size: 'cr80', sheet: 'letter' })}
        kind="admission"
        onEdit={vi.fn()}
      />,
    );
    expect(screen.getByRole('combobox', { name: /Holder sheet/ })).toHaveTextContent('Letter');
    unmount();
    render(
      <PrintBasics saved={saved({ size: 'third-letter' })} kind="admission" onEdit={vi.fn()} />,
    );
    expect(screen.queryByRole('combobox', { name: /Holder sheet/ })).toBeNull();
  });
});
