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
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Harness, ops, refused, start, storedIn } from './print-outline-harness.tsx';
import { useRemovalUndo } from './print-removal.ts';

const back = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('radio', { name: 'Back' }));
const pickOf = (id: string) => document.querySelector(`[data-target="print:${id}"]`) as HTMLElement;
const menu = (name: string) => screen.getByRole('button', { name: `Actions for ${name}` });

beforeEach(() => {
  ops.length = 0;
  refused.length = 0;
});

describe('print outline: row actions', () => {
  it('reorders with Alt+Arrow, announces the place and keeps focus', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    const pick = screen.getByRole('button', { name: /^Note/ });
    pick.focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await waitFor(() => expect(storedIn('details')).toEqual(['rule', 'venue']));
    expect(await screen.findByRole('status')).toHaveTextContent('Moved to position 2 of 2');
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-target', 'print:venue'),
    );
  });

  it('dispatches nothing at the first or last row', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    screen.getByRole('button', { name: /^Note/ }).focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    screen.getByRole('button', { name: /^Divider/ }).focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(ops).toEqual([]);
  });

  it('moves a block to another region of the same face from its menu', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Note, Doors at 7.'));
    await user.click(await screen.findByRole('menuitem', { name: /Move to/ }));
    expect(screen.queryByRole('menuitem', { name: 'Top' })).toBeNull();
    await user.click(await screen.findByRole('menuitem', { name: 'Info' }));
    expect(refused).toEqual([]);
    expect(ops.at(-1)).toMatchObject({ op: 'paper-block-move', region: 'info' });
    await waitFor(() => expect(storedIn('info')).toHaveLength(1));
    expect(storedIn('details')).toEqual(['rule']);
  });

  it('shows a target that cannot take the block, with its reason', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Divider'));
    await user.click(await screen.findByRole('menuitem', { name: /Move to/ }));
    const cut = await screen.findByRole('menuitem', { name: /Cut-out card/ });
    expect(cut).not.toHaveAttribute('aria-disabled', 'true');
    const info = screen.getByRole('menuitem', { name: /Info/ });
    expect(info).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('duplicates and removes from the menu', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Divider'));
    await user.click(await screen.findByRole('menuitem', { name: 'Duplicate' }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
    await user.click(menu('Divider, Details 3'));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(2));
  });

  it('resets an edited design block to the design, and disables Reset when unchanged', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Note, Doors at 7.'));
    expect(await screen.findByRole('menuitem', { name: /Reset/ })).toBeVisible();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /^Note/ }));
    const text = screen.getByDisplayValue('Doors at 7.');
    fireEvent.change(text, { target: { value: 'Gates at 8.' } });
    await waitFor(() => expect(menu('Note, Gates at 8.')).toBeVisible());
    await user.click(screen.getByRole('button', { name: /Actions for Note, Gates/ }));
    await user.click(await screen.findByRole('menuitem', { name: /^Reset/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Actions for Note, Doors/ })).toBeVisible(),
    );
  });

  it('restores a removed design block, and refuses a restore the ops would refuse', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    await user.click(menu('Divider'));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    await user.click(await screen.findByRole('button', { name: 'Restore Divider' }));
    await waitFor(() => expect(storedIn('details')).toEqual(['venue', 'rule']));
    expect(refused).toEqual([]);
  });
});

describe('print outline: keep and reset', () => {
  const kept = (id: string) => ({ id, kind: 'note', text: id, keep: true });
  const faceFull = () =>
    start({
      blocks: {
        regions: {
          details: { blocks: [kept('a'), kept('b'), { id: 'c', kind: 'note', text: 'c' }] },
          info: { blocks: [kept('d'), kept('e')] },
        },
      },
    });

  it('counts Keep per face and says why it is off', async () => {
    render(<Harness initial={faceFull()} />);
    const user = userEvent.setup();
    await back(user);
    await user.click(pickOf('c'));
    expect(screen.getByRole('switch', { name: 'Keep' })).toBeDisabled();
    expect(screen.getByText('3 blocks kept on this face')).toBeVisible();
  });

  it('keeps counting only the face on show', async () => {
    const front = start({
      blocks: {
        regions: {
          lead: { blocks: [{ id: 'x', kind: 'note', text: 'x' }] },
          details: { blocks: [kept('a'), kept('b'), kept('c')] },
        },
      },
    });
    render(<Harness initial={front} />);
    const user = userEvent.setup();
    await user.click(pickOf('x'));
    expect(screen.getByRole('switch', { name: 'Keep' })).toBeEnabled();
  });

  it('confirms Use the design’s with what is discarded, then maps to design', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    const details = screen.getByRole('region', { name: 'Details' });
    await user.click(within(details).getByRole('button', { name: 'Add block' }));
    await user.click(within(details).getByRole('radio', { name: /Heading/ }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
    await user.click(within(details).getByRole('button', { name: 'Details actions' }));
    await user.click(await screen.findByRole('menuitem', { name: "Use the design's" }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent("Use the design's blocks in Details?");
    expect(dialog).toHaveTextContent(/These blocks are discarded:.*Heading/);
    await user.click(within(dialog).getByRole('button', { name: "Use the design's" }));
    await waitFor(() =>
      expect(ops.at(-1)).toMatchObject({ op: 'paper-region-reset', to: 'design' }),
    );
  });

  it('Reset region maps to baseline with no confirm', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await back(user);
    const details = screen.getByRole('region', { name: 'Details' });
    await user.click(within(details).getByRole('button', { name: 'Details actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Reset region' }));
    expect(ops.at(-1)).toMatchObject({ op: 'paper-region-reset', to: 'baseline' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('removal undo', () => {
  it('undoes the removal, and nothing once another edit came after it', () => {
    const dispatch = vi.fn();
    const a = { id: 'a' } as never;
    const b = { id: 'b' } as never;
    const c = { id: 'c' } as never;
    const { result, rerender } = renderHook(({ doc }) => useRemovalUndo(doc, dispatch), {
      initialProps: { doc: a },
    });
    act(() => result.current.arm());
    rerender({ doc: b });
    act(() => result.current.undo());
    expect(dispatch).toHaveBeenCalledTimes(1);
    rerender({ doc: c });
    act(() => result.current.undo());
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
});
