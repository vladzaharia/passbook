import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';

const registry = vi.hoisted(() => [] as PrintDesign[]);
vi.mock('@/generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('@/generated/print-designs.ts')>()),
  PRINT_DESIGNS: registry,
}));

import { ALTERNATE, SIGNATURE } from '@/passkit/print/layout-fixtures.ts';
import { addSwitchShows, designById } from './print-add-rule.ts';
import { PrintBack } from './print-back.tsx';
import { PrintColours } from './print-colours.tsx';
import { PrintDesignPicker } from './print-designs.tsx';
import { printLook } from './print-look.ts';
import { nextEdit, PrintSlots } from './print-slots.tsx';

registry.push(SIGNATURE, ALTERNATE);

const summary = (d: PrintDesign, signature: boolean) => ({
  id: d.id,
  aliases: [],
  name: d.name,
  signature,
  kinds: [],
  blueprints: [],
  only: false,
  needs: [],
  sizes: ['cr80'],
  offers: [],
  options: [],
  mono: null,
  rank: 0,
});
const look = printLook({}, null, null);
const picker = (onPick = vi.fn()) => (
  <PrintDesignPicker
    orgId="o1"
    templateId="t1"
    size="cr80"
    current={SIGNATURE.id}
    look={look}
    onPick={onPick}
  />
);

describe('print design picker', () => {
  it('lists the signature first with a badge and picks an alternate', async () => {
    const onPick = vi.fn();
    renderTags(picker(onPick), {
      '/api/v1/orgs/o1/print-designs': () =>
        json({ designs: [summary(SIGNATURE, true), summary(ALTERNATE, false)], total: 2 }),
    });
    const radios = await screen.findAllByRole('radio');
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeChecked();
    expect(screen.getByText('Signature')).toBeInTheDocument();
    expect(await screen.findAllByTestId('print-scene')).not.toHaveLength(0);
    await userEvent.setup().click(radios[1] as HTMLElement);
    expect(onPick).toHaveBeenCalledWith(ALTERNATE.id);
  });

  it('shows an empty state when the catalogue has none', async () => {
    renderTags(picker(), {
      '/api/v1/orgs/o1/print-designs': () => json({ designs: [], total: 0 }),
    });
    expect(await screen.findByText('No designs yet')).toBeInTheDocument();
  });
});

describe('slot editor', () => {
  const slots = [
    { id: 'title', type: 'text', face: 'front' as const, bind: { role: 'name' }, editable: true },
    { id: 'code', type: 'code', face: 'front' as const, bind: null, editable: false },
  ];

  it('locks the code and edits the title', async () => {
    const onEdit = vi.fn();
    render(<PrintSlots slots={slots} edits={{}} onEdit={onEdit} />);
    expect(screen.getByText('Locked')).toBeInTheDocument();
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    await userEvent.setup().click(screen.getByRole('switch', { name: 'Show title' }));
    expect(onEdit).toHaveBeenCalledWith('title', { hide: true });
  });

  it('drops an edit that has nothing left', () => {
    expect(nextEdit({ hide: true }, { unhide: true })).toBeNull();
    expect(nextEdit({ role: 'a', label: 'x' }, { unbind: true })).toEqual({ label: 'x' });
  });
});

describe('colours and back', () => {
  it('disables brand without brand colours and starts custom from the pass', async () => {
    const onPick = vi.fn();
    render(<PrintColours palette="pass" look={look} hasBrand={false} onPick={onPick} />);
    expect(screen.getByRole('radio', { name: 'Brand' })).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Custom' }));
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ bg: look.colours.pass.bg, fg: look.colours.pass.fg }),
    );
  });

  it('adds a block and stops at six', async () => {
    const onChange = vi.fn();
    const six = Array.from({ length: 6 }, () => ({ text: 'x' }));
    const { rerender } = render(<PrintBack blocks={[]} onChange={onChange} />);
    await userEvent
      .setup()
      .click(screen.getAllByRole('button', { name: /Add block/ })[0] as HTMLElement);
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Text/)).toHaveValue('');
    await userEvent.setup().type(screen.getByLabelText(/Text/), 'Hello');
    await userEvent.setup().tab();
    expect(onChange).toHaveBeenLastCalledWith([{ text: 'Hello' }]);
    rerender(<PrintBack blocks={six} onChange={onChange} />);
    for (const b of screen.getAllByRole('button', { name: /Add block/ })) expect(b).toBeDisabled();
  });
});

describe('add to phone rule', () => {
  it('shows for a holder kind and a design with a claim code only', async () => {
    const design = designById(SIGNATURE.id);
    await waitFor(() => expect(design).toBeDefined());
    expect(addSwitchShows({ kind: 'badge', holder: true, design })).toBe(false);
    expect(addSwitchShows({ kind: 'admission', holder: false, design })).toBe(false);
    expect(addSwitchShows({ kind: 'admission', holder: true, design: undefined })).toBe(false);
  });
});
