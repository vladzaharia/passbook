import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../alert-dialog.tsx';
import { Dialog, DialogContent, DialogTrigger } from '../dialog.tsx';
import { Sheet, SheetContent } from '../sheet.tsx';
import { createFakeLessonStore } from './fake-store.ts';
import { LessonPanel } from './panel.tsx';

function viewport(px: number) {
  vi.stubGlobal('matchMedia', (q: string) => {
    const m = /max-width:\s*([\d.]+)px/.exec(q);
    return {
      matches: m ? px <= Number(m[1]) : false,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });
}

// jsdom has no popover API but keeps the UA rule that hides a popover that is not open.
beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = '[popover] { display: block !important; }';
  document.head.append(style);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('style');
});

const panel = () => document.querySelector<HTMLElement>('[data-lesson-panel]') as HTMLElement;
const inPanel = (name: string | RegExp) => within(panel()).getByRole('button', { name });

type Kind = 'alert' | 'sheet';

function Overlay({ kind }: { kind: Kind }) {
  const [open, setOpen] = useState(true);
  return kind === 'alert' ? (
    <ConfirmDialog open={open} onOpenChange={setOpen} title="Remove it" onConfirm={() => {}} />
  ) : (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetContent title="Details">
        <p>Body</p>
      </SheetContent>
    </Sheet>
  );
}

describe.each([
  ['alert dialog', 'alert', 'alertdialog', 'Remove it'],
  ['sheet', 'sheet', 'dialog', 'Details'],
] as const)('lesson panel in a %s', (_, kind, role, name) => {
  it('mounts inside it, takes focus, and Esc folds the panel only', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(
      <>
        <LessonPanel store={store} />
        <Overlay kind={kind} />
      </>,
    );
    const host = await screen.findByRole(role, { name });
    expect(host).toContainElement(panel());
    expect(document.documentElement).toHaveAttribute('data-lesson-hosted');
    const show = inPanel('Show me');
    act(() => show.focus());
    await userEvent.setup().click(show);
    expect(store.calls).toContain('showMe');
    await userEvent.setup().keyboard('{Escape}');
    expect(store.calls).toContain('setCollapsed:true');
    expect(screen.getByRole(role, { name })).toBeInTheDocument();
  });

  it('still closes on Esc outside the panel, and the panel returns to the body', async () => {
    viewport(1440);
    render(
      <>
        <LessonPanel store={createFakeLessonStore()} />
        <Overlay kind={kind} />
      </>,
    );
    await screen.findByRole(role, { name });
    await userEvent.setup().keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole(role)).toBeNull());
    expect(panel().parentElement).toBe(document.body);
  });
});

function Stack() {
  const [sheet, setSheet] = useState(true);
  const [dialog, setDialog] = useState(false);
  // The dialog opens after the sheet, so it is the newest host.
  useEffect(() => setDialog(true), []);
  return (
    <>
      <LessonPanel store={createFakeLessonStore()} />
      <Sheet open={sheet} onOpenChange={setSheet}>
        <SheetContent title="Details">
          <p>Body</p>
        </SheetContent>
      </Sheet>
      <Dialog open={dialog} onOpenChange={setDialog}>
        <DialogContent title="Rename">
          <p>Body</p>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe('lesson panel with a dialog over a sheet', () => {
  it('moves to the top overlay, then back to the sheet when the dialog closes', async () => {
    viewport(1440);
    render(<Stack />);
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    await waitFor(() => expect(dialog).toContainElement(panel()));
    act(() => inPanel('Hint').focus());
    await userEvent.setup().keyboard('{Escape}');
    expect(panel()).toHaveAttribute('data-pill');
    expect(screen.getByRole('dialog', { name: 'Rename' })).toBeInTheDocument();
    // Outside the panel, Esc still dismisses the dialog and the sheet is next in line.
    await userEvent.setup().keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename' })).toBeNull());
    const sheet = screen.getByRole('dialog', { name: 'Details' });
    await waitFor(() => expect(sheet).toContainElement(panel()));
  });
});

function Opener() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <LessonPanel store={createFakeLessonStore()} />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button type="button">Open rename</button>
        </DialogTrigger>
        <DialogContent title="Rename">
          <p>Body</p>
        </DialogContent>
      </Dialog>
    </>
  );
}

describe('focus on close', () => {
  it('returns to the panel, not the opener, when focus was in the panel', async () => {
    viewport(1440);
    render(<Opener />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Open rename' }));
    const dialog = await screen.findByRole('dialog', { name: 'Rename' });
    await waitFor(() => expect(dialog).toContainElement(panel()));
    act(() => inPanel('Hint').focus());
    // A click event on Close closes the dialog and leaves focus where it was: in the panel.
    act(() => screen.getByRole('button', { name: 'Close' }).click());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(inPanel('Hint')).toHaveFocus());
    expect(screen.getByRole('button', { name: 'Open rename' })).not.toHaveFocus();
  });

  it('still returns to the opener when focus was not in the panel', async () => {
    viewport(1440);
    render(<Opener />);
    const user = userEvent.setup();
    const opener = screen.getByRole('button', { name: 'Open rename' });
    await user.click(opener);
    await screen.findByRole('dialog', { name: 'Rename' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
