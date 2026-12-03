import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { Harness, ops, start, storedIn } from './print-outline-harness.tsx';

const back = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('radio', { name: 'Back' }));

beforeEach(() => {
  ops.length = 0;
});

describe('print outline: panels', () => {
  it('shows a control for two faces and only the regions the face draws', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    expect(screen.getByText('Top')).toBeInTheDocument();
    expect(screen.queryByText('Details')).toBeNull();
    await back(user);
    expect(screen.getByText('Details')).toBeInTheDocument();
    expect(screen.getByText('Info')).toBeInTheDocument();
    expect(screen.getByText('Cut-out card')).toBeInTheDocument();
    expect(screen.queryByText('Top')).toBeNull();
  });

  it('has no face control on one face', () => {
    render(<Harness faces={{ details: 'solo', info: 'solo' }} />);
    expect(screen.queryByRole('radiogroup', { name: 'Face' })).toBeNull();
  });

  it('puts Add block at the foot and offers a region only what it admits', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    const cut = screen.getByRole('region', { name: 'Cut-out card' });
    const add = within(cut).getByRole('button', { name: 'Add block' });
    expect(add.compareDocumentPosition(cut.querySelector('ol') as Node)).toBe(
      Node.DOCUMENT_POSITION_PRECEDING,
    );
    await user.click(add);
    const group = within(cut).getByRole('group', { name: 'Add a block' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.closest('label')?.textContent),
    ).toEqual(['Heading', 'Note', 'Field', 'Divider', 'Columns', 'Logo']);
  });

  it('disables a tile at its cap and says why in visible text', async () => {
    const lead = ['a', 'b', 'c'].map((id) => ({ id, kind: 'note', text: id }));
    render(<Harness initial={start({ blocks: { regions: { lead: { blocks: lead } } } })} />);
    const user = userEvent.setup();
    const panel = screen.getByRole('region', { name: 'Top' });
    await user.click(within(panel).getByRole('button', { name: 'Add block' }));
    expect(within(panel).getByRole('radio', { name: /Heading/ })).toBeDisabled();
    expect(within(panel).getAllByText('3 blocks on a card front')[0]).toBeVisible();
  });

  it('disables move and add kinds until the design has loaded', async () => {
    const stored = {
      blocks: { regions: { details: { blocks: [{ id: 'n', kind: 'note', text: 'x' }] } } },
    };
    render(<Harness faces={null} initial={start(stored)} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Actions for Note, x' }));
    expect(await screen.findByRole('menuitem', { name: /Move to/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add block' }));
    expect(screen.getByRole('radio', { name: /Heading/ })).toBeDisabled();
    expect(screen.getAllByText('Design loading')[0]).toBeVisible();
  });

  it('shows a fit badge on the row and its sentence once open', async () => {
    render(
      <Harness
        faces={{ details: 'solo' }}
        notes={[{ block: 'venue', text: 'Cut short.', badge: 'Cut short', tone: 'warning' }]}
      />,
    );
    const row = screen.getByTestId('block-venue');
    expect(within(row).getByText('Cut short')).toBeInTheDocument();
    expect(within(row).queryByText('Cut short.')).toBeNull();
    await userEvent.setup().click(within(row).getByRole('button', { name: /^Note/ }));
    expect(within(row).getByText('Cut short.')).toBeInTheDocument();
  });

  it('names a block by kind and summary, and tells repeats apart across regions', () => {
    const note = (id: string) => ({ id, kind: 'note', text: 'Same' });
    render(
      <Harness
        initial={start({
          blocks: {
            regions: {
              details: { blocks: [note('a')] },
              info: { blocks: [note('b')] },
            },
          },
        })}
        faces={{ details: 'back', info: 'back' }}
      />,
    );
    const names = screen
      .getAllByRole('button', { name: /^Actions for / })
      .map((b) => b.getAttribute('aria-label'));
    expect(new Set(names).size).toBe(2);
    expect(names[0]).toMatch(/^Actions for Note, Same, /);
  });
});

describe('print outline: new blocks', () => {
  it('selects and focuses the new block after the first Add in an unstored region', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    const details = screen.getByRole('region', { name: 'Details' });
    expect(storedIn('details')).toEqual([]);
    await user.click(within(details).getByRole('button', { name: 'Add block' }));
    await user.click(within(details).getByRole('radio', { name: /Heading/ }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
    const fresh = storedIn('details')[2] as string;
    const pick = await waitFor(() => {
      const el = document.querySelector(`[data-target="print:${fresh}"]`) as HTMLElement;
      expect(el).toHaveAttribute('aria-expanded', 'true');
      expect(el).toHaveFocus();
      return el;
    });
    expect(pick).toBeInTheDocument();
  });

  it('selects the copy after Duplicate in an unstored region', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(screen.getByRole('button', { name: 'Actions for Note, Doors at 7.' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
    const copy = storedIn('details').find((id) => id !== 'venue' && id !== 'rule') as string;
    await waitFor(() =>
      expect(document.querySelector(`[data-target="print:${copy}"]`)).toHaveAttribute(
        'aria-expanded',
        'true',
      ),
    );
  });
});
