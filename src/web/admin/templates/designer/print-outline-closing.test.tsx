import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { isUntouched } from '@/passkit/print/blocks/baseline.ts';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import type { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BASE, Harness, ops, stacks, start, stored, storedIn } from './print-outline-harness.tsx';
import { useRemovalUndo } from './print-removal.ts';
import { designerReducer, initialState } from './reducer.ts';

const back = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('radio', { name: 'Back' }));
const pickOf = (id: string) =>
  document.querySelector(`[data-target="${CSS.escape(`print:${id}`)}"]`);
const menu = (name: string) => screen.getByRole('button', { name: `Actions for ${name}` });
const head = (r: string) =>
  document.querySelector(`[data-target="scan-display:region-${r}"]`) as HTMLElement;
const focusedTarget = () => document.activeElement?.getAttribute('data-target');

beforeEach(() => {
  ops.length = 0;
});

describe('issue click-through', () => {
  const two = start({
    blocks: {
      regions: {
        lead: { blocks: [{ id: 'f', kind: 'note', text: 'front' }] },
        details: { blocks: [{ id: 'b', kind: 'note', text: 'back' }] },
      },
    },
  });

  it('switches to the block face, selects it and focuses it', async () => {
    render(<Harness initial={two} issues={['b']} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'issue b' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Back' })).toBeChecked());
    await waitFor(() => expect(focusedTarget()).toBe('print:b'));
    expect(pickOf('b')).toHaveAttribute('aria-expanded', 'true');
  });

  it('expands a region the user collapsed', async () => {
    render(<Harness initial={two} issues={['f']} />);
    const user = userEvent.setup();
    await user.click(head('lead'));
    expect(pickOf('f')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'issue f' }));
    await waitFor(() => expect(focusedTarget()).toBe('print:f'));
    expect(pickOf('f')).toHaveAttribute('aria-expanded', 'true');
  });

  it('works again after the face is switched or the region collapsed by hand', async () => {
    render(<Harness initial={two} issues={['b']} />);
    const user = userEvent.setup();
    const issue = screen.getByRole('button', { name: 'issue b' });
    await user.click(issue);
    await waitFor(() => expect(focusedTarget()).toBe('print:b'));
    await user.click(screen.getByRole('radio', { name: 'Front' }));
    expect(pickOf('b')).toBeNull();
    await user.click(issue);
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Back' })).toBeChecked());
    await waitFor(() => expect(focusedTarget()).toBe('print:b'));
    await user.click(head('details'));
    expect(pickOf('b')).toBeNull();
    await user.click(issue);
    await waitFor(() => expect(pickOf('b')).toHaveAttribute('aria-expanded', 'true'));
    await waitFor(() => expect(focusedTarget()).toBe('print:b'));
  });
});

describe('print outline: closing round', () => {
  it('moves from an unstored region and lands selection and focus on the block', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Note, Doors at 7.'));
    await user.click(await screen.findByRole('menuitem', { name: /Move to/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Info' }));
    await waitFor(() => expect(storedIn('info')).toHaveLength(1));
    await waitFor(() => expect(focusedTarget()).toBe(`print:${storedIn('info')[0]}`));
  });

  it('leaves the undo and redo stacks alone at the first and last row', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Divider'));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(ops.map((o) => o.op)).toEqual(['paper-block-duplicate']));
    await waitFor(() => expect(stacks.past).toBeGreaterThan(0));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    const before = { ...stacks };
    const first = screen.getAllByRole('button', { name: /^Note/ })[0] as HTMLElement;
    first.focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    const last = pickOf(storedIn('details').at(-1) as string) as HTMLElement;
    last.focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(stacks).toEqual(before);
    expect(ops).toHaveLength(1);
  });

  it('Reset returns an edited design block to the design, untouched again', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(pickOf('venue') as HTMLElement);
    fireEvent.change(screen.getByDisplayValue('Doors at 7.'), { target: { value: 'Gates at 8.' } });
    await waitFor(() => expect(menu('Note, Gates at 8.')).toBeVisible());
    await user.click(menu('Note, Gates at 8.'));
    await user.click(await screen.findByRole('menuitem', { name: /^Reset/ }));
    await waitFor(() => expect(menu('Note, Doors at 7.')).toBeVisible());
    const block = stored('details').find((b) => b.id === 'venue') as Block;
    expect(block).toMatchObject({ text: 'Doors at 7.' });
    expect(
      isUntouched(
        block,
        BASE.details?.find((b) => b.id === 'venue'),
      ),
    ).toBe(true);
  });

  it('returns focus to the row menu button after the menu closes', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Divider'));
    await screen.findByRole('menuitem', { name: 'Duplicate' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(menu('Divider')).toHaveFocus());
  });

  it('returns focus to the panel menu button after a cancelled confirm', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    const details = screen.getByRole('region', { name: 'Details' });
    await user.click(within(details).getByRole('button', { name: 'Details actions' }));
    await user.click(await screen.findByRole('menuitem', { name: "Use the design's" }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(within(details).getByRole('button', { name: 'Details actions' })).toHaveFocus(),
    );
  });

  it('lists a block moved in among those Use the design’s discards', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Note, Doors at 7.'));
    await user.click(await screen.findByRole('menuitem', { name: /Move to/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Info' }));
    await waitFor(() => expect(storedIn('info')).toHaveLength(1));
    const info = screen.getByRole('region', { name: 'Info' });
    await user.click(within(info).getByRole('button', { name: 'Info actions' }));
    await user.click(await screen.findByRole('menuitem', { name: "Use the design's" }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(/discarded:.*Note.*Doors/);
  });
});

describe('removal undo with the designer state', () => {
  const setup = () => {
    const doc = start({
      blocks: {
        regions: {
          details: {
            blocks: [
              { id: 'a', kind: 'note', text: 'a' },
              { id: 'b', kind: 'note', text: 'b' },
            ],
          },
        },
      },
    });
    return renderHook(() => {
      const [state, dispatch] = useReducer(designerReducer, doc, (d) => initialState(d));
      const removal = useRemovalUndo(state.doc, dispatch);
      const edit = (op: Parameters<typeof applyOpWith>[1]) =>
        dispatch({ type: 'edit', op, at: 0, baselines: BASE });
      return { state, removal, edit };
    });
  };
  const text = (r: ReturnType<typeof setup>['result']) =>
    (
      (
        r.current.state.doc.manifest.paper as {
          blocks: { regions: Record<string, { blocks: Block[] }> };
        }
      ).blocks.regions.details?.blocks ?? []
    ).map((b) => `${b.id}:${(b as { text?: string }).text}`);

  it('brings the removed block back when nothing came after it', () => {
    const r = setup();
    act(() => {
      r.result.current.removal.arm();
      r.result.current.edit({ op: 'paper-block-remove', id: 'a' });
    });
    expect(text(r.result)).toEqual(['b:b']);
    act(() => r.result.current.removal.undo());
    expect(text(r.result)).toEqual(['a:a', 'b:b']);
  });

  it('keeps the later edit, and does not revert it, once another edit came after the removal', () => {
    const r = setup();
    act(() => {
      r.result.current.removal.arm();
      r.result.current.edit({ op: 'paper-block-remove', id: 'a' });
    });
    act(() =>
      r.result.current.edit({ op: 'paper-block-set', id: 'b', patch: { text: 'later' } } as never),
    );
    act(() => r.result.current.removal.undo());
    expect(text(r.result)).toEqual(['b:later']);
  });
});
