import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { describe, expect, it } from 'vitest';
import { json } from '@/web/lib/test-utils.tsx';
import { TooltipProvider } from '../../../ui/index.ts';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { DesignerProvider } from './context.tsx';
import { sampleDoc } from './fixtures.ts';
import { designerReducer, initialState } from './reducer.ts';
import { ImagesSection } from './section-images.tsx';

let latest = sampleDoc();
function Harness() {
  const [state, dispatch] = useReducer(designerReducer, undefined, () => initialState(sampleDoc()));
  latest = state.doc;
  return (
    <DesignerProvider
      value={{
        state,
        doc: state.doc,
        edit: (op) => dispatch({ type: 'edit', op }),
        select: () => {},
        focusTarget: () => {},
        dispatch,
        assetBase: '/assets',
        readOnly: false,
        orgId: 'o1',
        stamps: { count: 0, setCount: () => {} },
      }}
    >
      <TooltipProvider>
        <ImagesSection />
      </TooltipProvider>
    </DesignerProvider>
  );
}

function png(width: number, height: number, size = 32): File {
  const bytes = new Uint8Array(size);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  view.setUint32(12, 0x49484452);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], 'art.png', { type: 'image/png' });
}

const show = () => renderTags(<Harness />, { '/api/v1/orgs/o1/pass-setup': () => json({}) });

describe('Designer print images', () => {
  it('groups the print slots under Print, with sponsors folded until one is set', async () => {
    show();
    const list = await screen.findByRole('list', { name: 'Print images' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(7);
    expect(within(list).getByText('1012 × 638 px', { selector: 'li:first-child *' })).toBeTruthy();
    const print = screen.getByText('Print').closest('details') as HTMLDetailsElement;
    const sponsors = screen.getByText('Sponsors').closest('details') as HTMLDetailsElement;
    expect(print.open).toBe(true);
    expect(sponsors.open).toBe(false);
    expect(within(sponsors).getAllByRole('listitem')).toHaveLength(5);
  });

  it('takes 4 MB, not one byte more', async () => {
    const user = userEvent.setup();
    show();
    const list = await screen.findByRole('list', { name: 'Print images' });
    const row = within(list).getByText('Print front').closest('li') as HTMLElement;
    const input = row.querySelector('input[type=file]') as HTMLInputElement;
    await user.upload(input, png(1100, 700, 4_000_000));
    await waitFor(() => expect(latest.assets.some((a) => a.name === 'print-front.png')).toBe(true));
    await user.upload(input, png(1100, 700, 4_000_001));
    expect(await within(row).findByText(/over 4 MB/)).toBeInTheDocument();
  });

  it('refuses an image over 4 MP', async () => {
    const user = userEvent.setup();
    show();
    const list = await screen.findByRole('list', { name: 'Print images' });
    const row = within(list).getByText('Print front').closest('li') as HTMLElement;
    await user.upload(row.querySelector('input[type=file]') as HTMLInputElement, png(2000, 2001));
    expect(await within(row).findByText(/over 4 MP/)).toBeInTheDocument();
    expect(latest.assets.some((a) => a.name === 'print-front.png')).toBe(false);
  });

  it('adds a print image named by its slot, and warns when it is too small', async () => {
    const user = userEvent.setup();
    show();
    const list = await screen.findByRole('list', { name: 'Print images' });
    const row = within(list).getByText('Print front').closest('li') as HTMLElement;
    await user.upload(row.querySelector('input[type=file]') as HTMLInputElement, png(800, 500));
    await waitFor(() =>
      expect(latest.assets.find((a) => a.name === 'print-front.png')).toMatchObject({
        slot: 'print-front',
        width: 800,
        height: 500,
      }),
    );
    expect(await within(list).findByText(/Needs 1012 × 638 px/)).toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Remove print front' }));
    expect(latest.assets.some((a) => a.name === 'print-front.png')).toBe(false);
  });
});
