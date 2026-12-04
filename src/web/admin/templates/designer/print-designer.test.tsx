import { render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PRINT_DESIGN_INDEX } from '@/generated/print-designs.ts';
import { ALTERNATE, SIGNATURE } from '@/passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { addSwitchShows } from './print-add-rule.ts';
import { PrintColours } from './print-colours.tsx';
import { remember, useDesign } from './print-design-load.ts';
import { PrintDesignPicker } from './print-designs.tsx';
import { nextEdit } from './print-fixed-row.tsx';
import { printLook } from './print-look.ts';

// The fixtures are not in the index, so they cannot be loaded; the picker draws them from here.
remember(SIGNATURE);
remember(ALTERNATE);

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

  it('stretches every tile to the row, with or without the Signature chip', async () => {
    renderTags(picker(), {
      '/api/v1/orgs/o1/print-designs': () =>
        json({ designs: [summary(SIGNATURE, true), summary(ALTERNATE, false)], total: 2 }),
    });
    for (const radio of await screen.findAllByRole('radio')) {
      const tile = radio.closest('label') as HTMLElement;
      expect(tile.lastElementChild).toHaveClass('h-full', 'w-full');
      expect(tile.parentElement).toHaveClass('flex');
    }
  });

  it('shows an empty state when the catalogue has none', async () => {
    renderTags(picker(), {
      '/api/v1/orgs/o1/print-designs': () => json({ designs: [], total: 0 }),
    });
    expect(await screen.findByText('No designs yet')).toBeInTheDocument();
  });
});

describe('slot edit', () => {
  it('drops an edit that has nothing left', () => {
    expect(nextEdit({ hide: true }, { unhide: true })).toBeNull();
    expect(nextEdit({ role: 'a', label: 'x' }, { unbind: true })).toEqual({ label: 'x' });
  });
});

describe('colours', () => {
  it('disables brand without brand colours and starts custom from the pass', async () => {
    const onPick = vi.fn();
    render(<PrintColours palette="pass" look={look} hasBrand={false} onPick={onPick} />);
    expect(screen.getByRole('radio', { name: 'Brand' })).toBeDisabled();
    await userEvent.setup().click(screen.getByRole('radio', { name: 'Custom' }));
    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ bg: look.colours.pass.bg, fg: look.colours.pass.fg }),
    );
  });
});

describe('add to phone rule', () => {
  it('shows for a holder kind and a design with a claim code only', async () => {
    const id = PRINT_DESIGN_INDEX[0]?.id;
    const { result } = renderHook(() => useDesign(id));
    await waitFor(() => expect(result.current.design?.id).toBe(id));
    const { design } = result.current;
    expect(addSwitchShows({ kind: 'admission', holder: false, design })).toBe(false);
    expect(addSwitchShows({ kind: 'admission', holder: true, design: undefined })).toBe(false);
  });

  it('holds its place while the design loads, for a holder kind only', () => {
    const loading = { design: undefined, loading: true };
    expect(addSwitchShows({ kind: 'admission', holder: true, ...loading })).toBe(true);
    expect(addSwitchShows({ kind: 'admission', holder: false, ...loading })).toBe(false);
    expect(addSwitchShows({ kind: 'badge', holder: true, ...loading })).toBe(false);
  });
});
