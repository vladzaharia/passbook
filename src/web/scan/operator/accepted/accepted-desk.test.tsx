import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import '../../../lib/test-utils.tsx';
import { sessionFixture } from '../../boot/session.test-support.ts';
import { DeskSignalContext, NO_SIGNAL } from '../../practice-ui/desk-signal.tsx';
import { InputModeContext } from '../workspace/input-mode.ts';
import { AcceptedDesk } from './accepted-desk.tsx';
import type { CurrentTemplate } from './accepted-model.ts';
import { AcceptedSourceContext, previewSource } from './use-accepted-passes.ts';

const tpl = (id: string, name: string) => ({
  id,
  name,
  style: 'generic',
  formats: [],
  actions: [],
});
const session = (names: string[] = ['Day pass', 'Member', 'Guest']) =>
  sessionFixture({ templates: names.map((n, i) => tpl(`t${i}`, n)) }) as ScanSession;

function mount(
  over: { current?: CurrentTemplate | null; mode?: 'keys' | 'touch'; names?: string[] } = {},
) {
  const emit = vi.fn();
  const view = render(
    <DeskSignalContext.Provider value={{ ...NO_SIGNAL, emit }}>
      <InputModeContext.Provider value={over.mode ?? 'keys'}>
        <AcceptedDesk session={session(over.names)} current={over.current ?? null} />
      </InputModeContext.Provider>
    </DeskSignalContext.Provider>,
  );
  return { emit, ...view };
}
const stack = () => screen.getByRole('button', { name: /Accepted passes/ });
const panel = () => screen.queryByTestId('op-accepted-panel');
const open = async () => {
  fireEvent.click(stack());
  await screen.findByTestId('op-accepted-panel');
};

describe('the accepted passes stack', () => {
  it('counts the passes and opens the first one in the panel', async () => {
    mount();
    expect(stack()).toHaveTextContent('Accepted passes · 3');
    await open();
    expect(screen.getByRole('heading', { name: 'Day pass' })).toBeInTheDocument();
    expect(panel()).toHaveAttribute('aria-modal', 'false');
    // Not a Radix-style open dialog: the Desk keys must stay live behind it.
    expect(panel()).not.toHaveAttribute('data-state');
  });

  it('lifts the record template to the front as This pass', async () => {
    mount({ current: { name: 'guest' } });
    expect(stack()).toHaveTextContent('This pass');
    await open();
    expect(screen.getByRole('heading', { name: 'Guest' })).toBeInTheDocument();
    expect(screen.getByTestId('op-accepted-panel')).toHaveTextContent('This pass');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
  });

  it('steps with the arrows, round the ends, and keeps the form', async () => {
    mount();
    await open();
    fireEvent.click(screen.getByRole('radio', { name: 'In the email' }));
    fireEvent.click(screen.getByTestId('op-accepted-prev'));
    expect(screen.getByRole('heading', { name: 'Guest' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'In the email' })).toBeChecked();
    fireEvent.click(screen.getByTestId('op-accepted-next'));
    expect(screen.getByRole('heading', { name: 'Day pass' })).toBeInTheDocument();
  });

  it('shows only the forms a scanner can draw, and the email says no code here', async () => {
    mount();
    await open();
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Wallet',
      'Email',
      'Page',
    ]);
    fireEvent.click(screen.getByRole('radio', { name: 'In the email' }));
    await waitFor(() => expect(document.querySelector('[data-kind="email"]')).not.toBeNull());
  });

  it('has no arrows for a single pass', async () => {
    mount({ names: ['Day pass'] });
    await open();
    expect(screen.queryByTestId('op-accepted-next')).toBeNull();
  });

  it('tells the practice layer: open, Email shown, closed', async () => {
    const { emit } = mount({ mode: 'touch' });
    await open();
    expect(emit).toHaveBeenLastCalledWith('panel_open', 'open_accepted');
    fireEvent.click(screen.getByRole('radio', { name: 'In the email' }));
    expect(emit).toHaveBeenLastCalledWith('form_shown', 'show_form');
    fireEvent.click(screen.getByTestId('op-accepted-close'));
    expect(emit).toHaveBeenLastCalledWith('panel_closed', 'close_panel');
    expect(panel()).toBeNull();
    // Touch hands focus back to the stack, not to a field.
    expect(document.activeElement).toBe(stack());
  });

  it('Esc closes the panel and nothing else sees it', async () => {
    const { emit } = mount();
    const later = vi.fn();
    window.addEventListener('keydown', (e) => later(e.defaultPrevented));
    await open();
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    });
    expect(panel()).toBeNull();
    expect(emit).toHaveBeenLastCalledWith('panel_closed', 'close_panel');
    expect(later).toHaveBeenCalledWith(true);
  });

  it('Esc with a typed field leaves the field its Esc', async () => {
    mount();
    await open();
    const input = document.createElement('input');
    input.value = 'Maya';
    document.body.append(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(panel()).not.toBeNull();
    input.remove();
  });

  it('the stack bar closes an open panel', async () => {
    mount();
    await open();
    fireEvent.click(stack());
    expect(panel()).toBeNull();
  });

  it('falls back to a sample Day pass when the device lists no template', () => {
    mount({ names: [] });
    expect(stack()).toHaveTextContent('Accepted passes · 1');
  });

  it('a pointer open leaves focus where it was; a keyboard open moves it into the panel', async () => {
    mount();
    const search = document.createElement('input');
    search.setAttribute('data-operator-search', '');
    document.body.append(search);
    search.focus();
    fireEvent.click(stack(), { detail: 1 });
    await screen.findByTestId('op-accepted-panel');
    expect(document.activeElement).toBe(search);
    fireEvent.click(stack(), { detail: 1 });
    fireEvent.click(stack(), { detail: 0 });
    await screen.findByTestId('op-accepted-panel');
    await waitFor(() => expect(document.activeElement).toBe(panel()));
    search.remove();
  });

  it('Esc in an empty note field goes to the field; in the empty search field it closes the panel', async () => {
    mount();
    await open();
    const note = document.createElement('textarea');
    document.body.append(note);
    fireEvent.keyDown(note, { key: 'Escape' });
    expect(panel()).not.toBeNull();
    note.remove();
    const search = document.createElement('input');
    search.setAttribute('data-operator-search', '');
    document.body.append(search);
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(panel()).toBeNull();
    search.remove();
  });

  it('shows a quiet strip while the feed loads, then the stack', async () => {
    let done: (p: ReturnType<typeof previewSource>) => void = () => undefined;
    const source: typeof previewSource = (s, n) =>
      new Promise((r) => {
        done = () => r(previewSource(s, n) as never);
      }) as never;
    render(
      <AcceptedSourceContext.Provider value={source}>
        <AcceptedDesk session={session()} current={null} />
      </AcceptedSourceContext.Provider>,
    );
    expect(screen.getByTestId('op-accepted-strip')).toHaveTextContent('loading');
    expect(screen.queryByRole('button', { name: /Accepted passes/ })).toBeNull();
    act(() => done([] as never));
    await waitFor(() => expect(screen.queryByTestId('op-accepted-strip')).toBeNull());
    expect(stack()).toHaveTextContent('Accepted passes · 3');
  });

  it('shows a quiet strip when the feed fails', async () => {
    render(
      <AcceptedSourceContext.Provider value={() => Promise.reject(new Error('down'))}>
        <AcceptedDesk session={session()} current={null} />
      </AcceptedSourceContext.Provider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('op-accepted-strip')).toHaveTextContent('not loaded'),
    );
  });
});
