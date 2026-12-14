import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Dialog, DialogContent } from '../dialog.tsx';
import { createFakeLessonStore, type FakeLessonStore } from './fake-store.ts';
import { LessonPanel } from './panel.tsx';

/** A viewport `px` wide: every `(max-width: N px)` query is answered against it. */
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

function Wizard({ store, open }: { store: FakeLessonStore; open: boolean }) {
  const [on, setOn] = useState(open);
  return (
    <>
      <button type="button" onClick={() => setOn(false)}>
        Close wizard
      </button>
      <LessonPanel store={store} />
      <Dialog open={on} onOpenChange={setOn}>
        <DialogContent title="New template" closeButton>
          <label>
            Name
            <input data-autofocus />
          </label>
        </DialogContent>
      </Dialog>
    </>
  );
}

// jsdom has no popover API but keeps the UA rule that hides a popover that is not open.
beforeAll(() => {
  const style = document.createElement('style');
  style.textContent = '[popover] { display: block !important; }';
  document.head.append(style);
});

const panel = () => document.querySelector<HTMLElement>('[data-lesson-panel]');

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('style');
});

describe('LessonPanel', () => {
  it('marks a step that could not be saved, and clears it when it passes', () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    expect(screen.queryByText('Not saved')).toBeNull();
    act(() => store.set({ failed: true }));
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    act(() => store.set({ failed: false, phase: 'passed' }));
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('docks at 1440 with the step, the footer and one Buddy', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    expect(panel()).toHaveAttribute('data-mode', 'dock');
    expect(panel()?.parentElement).toBe(document.body);
    expect(document.documentElement).toHaveAttribute('data-lesson-dock');
    expect(document.documentElement.style.getPropertyValue('--lesson-dock')).toBe('360px');
    expect(screen.getByText('Name the template')).toBeInTheDocument();
    expect(panel()?.querySelectorAll('.wl-buddy')).toHaveLength(1);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show me' }));
    await user.click(screen.getByRole('button', { name: 'Hint' }));
    await user.click(screen.getByRole('button', { name: 'Skip step' }));
    await user.click(screen.getByRole('button', { name: 'Pause' }));
    expect(store.calls).toEqual(['showMe', 'toggleHint', 'skip', 'pause']);
    expect(screen.getByText('Paused')).toBeInTheDocument();
  });

  it('draws the 16 px labelled Rehearsal badge in the docked header', () => {
    viewport(1440);
    render(<LessonPanel store={createFakeLessonStore()} />);
    const mark = screen.getByRole('img', { name: 'Rehearsal' });
    expect(mark).toHaveAttribute('data-brand-shape', 'mark');
    expect(mark.closest('h2')).toBeNull();
    expect((mark as HTMLElement).style.getPropertyValue('--pb-size')).toBe('16px');
  });

  it('shows the hint under Hide hint and Next on a read-only step', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Hint' }));
    expect(screen.getByText('The field is at the top of the form.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide hint' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    const step = store.getSnapshot()?.step;
    if (!step) throw new Error('no step');
    act(() => store.set({ step: { ...step, point: true } }));
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
  });

  it('names the phases: passed, wrong turn, blocked, finished', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    act(() => store.set({ phase: 'passed', tick: 1 }));
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(panel()?.querySelector('.wl-step-done')).not.toBeNull();
    act(() => store.set({ phase: 'wrongTurn' }));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back to the lesson' }));
    act(() =>
      store.set({ phase: 'blocked', blocked: { need: 'Needs templates access.', next: 'Fields' } }),
    );
    expect(screen.getByText('Needs templates access.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Next chapter' }));
    act(() =>
      store.set({
        phase: 'finished',
        made: [{ id: 'm1', kind: 'Template', label: 'Practice pass' }],
        upNext: { id: 'next', title: 'Issue a pass' },
      }),
    );
    expect(screen.getByText('Practice pass')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(screen.getByRole('button', { name: 'Next: Issue a pass' }));
    expect(store.calls).toEqual(['back', 'nextChapter', 'keep', 'discard', 'startNext']);
  });

  it('ends the lesson from the step footer', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'End lesson' }));
    expect(store.calls).toContain('end');
  });

  it('is a bottom sheet under 1024 and keeps the page clear of it', () => {
    viewport(834);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    expect(panel()).toHaveAttribute('data-mode', 'sheet');
    expect(panel()).not.toHaveAttribute('data-min');
    expect(document.documentElement).toHaveAttribute('data-lesson-bar');
    expect(document.documentElement).not.toHaveAttribute('data-lesson-dock');
    act(() => store.set({ collapsed: true }));
    expect(panel()).toHaveAttribute('data-min');
    expect(document.documentElement).toHaveAttribute('data-lesson-bar');
  });

  it('collapses to a pill in the dock and expands from it', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<LessonPanel store={store} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Collapse' }));
    expect(panel()).toHaveAttribute('data-pill');
    expect(document.documentElement).not.toHaveAttribute('data-lesson-dock');
    const pill = screen.getByRole('button', { name: /Expand: Make a template/ });
    expect(pill).toHaveTextContent('Step 3 of 9');
    await user.click(pill);
    expect(panel()).not.toHaveAttribute('data-pill');
  });

  it('renders nothing while no lesson is active', () => {
    viewport(1440);
    render(<LessonPanel store={createFakeLessonStore(null)} />);
    expect(panel()).toBeNull();
  });
});

describe('LessonPanel beside a dialog', () => {
  it('lets focus enter the panel while the dialog stays open and visible', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<Wizard store={store} open />);
    const dialog = await screen.findByRole('dialog', { name: 'New template' });
    expect(dialog).toContainElement(panel());
    const show = within(panel() as HTMLElement).getByRole('button', { name: 'Show me' });
    act(() => show.focus());
    expect(show).toHaveFocus();
    await userEvent.setup().click(show);
    expect(store.calls).toContain('showMe');
    expect(screen.getByRole('dialog', { name: 'New template' })).toBeInTheDocument();
    for (let el: Element | null = panel(); el; el = el.parentElement)
      expect(el).not.toHaveAttribute('aria-hidden', 'true');
    expect(document.documentElement).toHaveAttribute('data-lesson-hosted');
  });

  it('folds on Esc and the dialog stays open', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<Wizard store={store} open />);
    await screen.findByRole('dialog');
    const user = userEvent.setup();
    act(() =>
      within(panel() as HTMLElement)
        .getByRole('button', { name: 'Hint' })
        .focus(),
    );
    await user.keyboard('{Escape}');
    expect(store.calls).toContain('setCollapsed:true');
    expect(panel()).toHaveAttribute('data-pill');
    expect(screen.getByRole('dialog', { name: 'New template' })).toBeInTheDocument();
    // Focus moved to the pill; a second Esc, now outside the open panel, goes to the dialog.
    expect(within(panel() as HTMLElement).getByRole('button', { name: /Expand/ })).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('leaves Esc to the dialog when focus is not in the panel', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<Wizard store={store} open />);
    await screen.findByRole('dialog');
    await userEvent.setup().keyboard('{Escape}');
    expect(store.calls).not.toContain('setCollapsed:true');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('switches host when the dialog closes, and carries focus to the same control', async () => {
    viewport(1440);
    const store = createFakeLessonStore();
    render(<Wizard store={store} open />);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toContainElement(panel());
    const hint = within(panel() as HTMLElement).getByRole('button', { name: 'Hint' });
    act(() => hint.focus());
    act(() => {
      screen.getByRole('button', { name: 'Close wizard', hidden: true }).click();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(panel()?.parentElement).toBe(document.body);
    expect(document.documentElement).not.toHaveAttribute('data-lesson-hosted');
    await waitFor(() =>
      expect(within(panel() as HTMLElement).getByRole('button', { name: /Hint/ })).toHaveFocus(),
    );
  });

  it('is a one-line bar from 1024 to 1279 while a dialog is open, the dock again after', async () => {
    viewport(1100);
    const store = createFakeLessonStore();
    render(<Wizard store={store} open />);
    await screen.findByRole('dialog');
    expect(panel()).toHaveAttribute('data-mode', 'compact');
    expect(within(panel() as HTMLElement).getByText('Name the template')).toBeInTheDocument();
    expect(within(panel() as HTMLElement).queryByRole('button', { name: 'Hint' })).toBeNull();
    expect(panel()?.querySelectorAll('.wl-buddy')).toHaveLength(0);
    act(() => {
      screen.getByRole('button', { name: 'Close wizard', hidden: true }).click();
    });
    await waitFor(() => expect(panel()).toHaveAttribute('data-mode', 'dock'));
  });

  it('is the sheet under 1024 with a dialog open', async () => {
    viewport(834);
    render(<Wizard store={createFakeLessonStore()} open />);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toContainElement(panel());
    expect(panel()).toHaveAttribute('data-mode', 'sheet');
  });
});
