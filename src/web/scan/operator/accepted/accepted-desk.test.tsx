import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import '../../../lib/test-utils.tsx';
import { fixtureSource, installAccepted } from '../../accepted/demo-source.ts';
import type { CurrentTemplate } from '../../accepted/model.ts';
import { setAcceptedSource } from '../../accepted/source.ts';
import { sessionFixture } from '../../boot/session.test-support.ts';
import { DeskSignalContext, NO_SIGNAL } from '../../practice-ui/desk-signal.tsx';
import { InputModeContext } from '../workspace/input-mode.ts';
import { AcceptedDesk } from './accepted-desk.tsx';

const tpl = (id: string, name: string) => ({
  id,
  name,
  style: 'generic',
  formats: [],
  actions: [],
});
const NAMES = ['Day pass', 'Member', 'Guest'];
const session = (names: string[] = NAMES) =>
  sessionFixture({ templates: names.map((n, i) => tpl(`t${i}`, n)) }) as ScanSession;

beforeEach(() => installAccepted(NAMES));
afterEach(() => setAcceptedSource(null));

function view(
  over: { current?: CurrentTemplate | null; mode?: 'keys' | 'touch'; names?: string[] } = {},
) {
  const emit = vi.fn();
  if (over.names) installAccepted(over.names);
  const out = render(
    <DeskSignalContext.Provider value={{ ...NO_SIGNAL, emit }}>
      <InputModeContext.Provider value={over.mode ?? 'keys'}>
        <AcceptedDesk session={session(over.names)} current={over.current ?? null} />
      </InputModeContext.Provider>
    </DeskSignalContext.Provider>,
  );
  return { emit, ...out };
}
/** Mounts and waits for the stack: the feed loads first. */
async function mount(over: Parameters<typeof view>[0] = {}) {
  const v = view(over);
  await screen.findByRole('button', { name: /Accepted passes/ });
  return v;
}
const stack = () => screen.getByRole('button', { name: /Accepted passes/ });
const panel = () => screen.queryByTestId('op-accepted-panel');
const open = async () => {
  fireEvent.click(stack());
  await screen.findByTestId('op-accepted-panel');
};
const tab = (k: string) => screen.getByTestId(`accepted-tab-${k}`);

describe('the accepted passes stack', () => {
  it('counts the passes and opens the first one in the panel', async () => {
    await mount();
    expect(stack()).toHaveTextContent('Accepted passes · 3');
    await open();
    expect(screen.getByRole('heading', { name: 'Day pass' })).toBeInTheDocument();
    expect(panel()).toHaveAttribute('aria-modal', 'false');
    // Not a Radix-style open dialog: the Desk keys must stay live behind it.
    expect(panel()).not.toHaveAttribute('data-state');
  });

  it('lifts the record template to the front as This pass', async () => {
    await mount({ current: { name: 'guest' } });
    expect(stack()).toHaveTextContent('This pass');
    await open();
    expect(screen.getByRole('heading', { name: 'Guest' })).toBeInTheDocument();
    expect(panel()).toHaveTextContent('This pass');
    expect(screen.getByRole('img', { name: '1 of 3' })).toBeInTheDocument();
  });

  it('steps with the arrows, round the ends, and keeps the form', async () => {
    await mount();
    await open();
    fireEvent.click(tab('email'));
    fireEvent.click(screen.getByTestId('accepted-prev'));
    expect(screen.getByRole('heading', { name: 'Guest' })).toBeInTheDocument();
    expect(tab('email')).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByTestId('accepted-next'));
    expect(screen.getByRole('heading', { name: 'Day pass' })).toBeInTheDocument();
  });

  it('shows the forms the preview has, and the email draws', async () => {
    await mount();
    await open();
    expect(screen.getAllByRole('tab').length).toBeGreaterThanOrEqual(3);
    fireEvent.click(tab('email'));
    await waitFor(() => expect(document.querySelector('[data-kind="email"]')).not.toBeNull());
  });

  it('has no arrows for a single pass', async () => {
    await mount({ names: ['Day pass'] });
    await open();
    expect(screen.queryByTestId('accepted-next')).toBeNull();
  });

  it('tells the practice layer: open, Email shown, closed', async () => {
    const { emit } = await mount({ mode: 'touch' });
    await open();
    expect(emit).toHaveBeenLastCalledWith('panel_open', 'open_accepted');
    fireEvent.click(tab('email'));
    expect(emit).toHaveBeenLastCalledWith('form_shown', 'show_form');
    fireEvent.click(screen.getByTestId('op-accepted-close'));
    expect(emit).toHaveBeenLastCalledWith('panel_closed', 'close_panel');
    expect(panel()).toBeNull();
    // Touch hands focus back to the stack, not to a field.
    expect(document.activeElement).toBe(stack());
  });

  it('Esc closes the panel and nothing else sees it', async () => {
    const { emit } = await mount();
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
    await mount();
    await open();
    const input = document.createElement('input');
    input.value = 'Maya';
    document.body.append(input);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(panel()).not.toBeNull();
    input.remove();
  });

  it('the stack bar closes an open panel', async () => {
    await mount();
    await open();
    fireEvent.click(stack());
    expect(panel()).toBeNull();
  });

  it('is hidden with no source or no template', () => {
    setAcceptedSource(null);
    view();
    expect(screen.queryByTestId('op-accepted-stack')).toBeNull();
    expect(screen.queryByTestId('op-accepted-strip')).toBeNull();
    installAccepted(NAMES);
    view({ names: [] });
    expect(screen.queryByTestId('op-accepted-stack')).toBeNull();
  });

  it('shows the surface when a source is installed after mount', async () => {
    setAcceptedSource(null);
    view();
    expect(screen.queryByTestId('op-accepted-stack')).toBeNull();
    act(() => installAccepted(NAMES));
    await screen.findByRole('button', { name: /Accepted passes/ });
  });

  it('a pointer open leaves focus where it was; a keyboard open moves it into the panel', async () => {
    await mount();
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
    await mount();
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
    let done: () => void = () => undefined;
    setAcceptedSource({
      load: (s) =>
        new Promise((r) => {
          done = () => r(fixtureSource(NAMES).load(s));
        }),
    });
    view();
    expect(screen.getByTestId('op-accepted-strip')).toHaveTextContent('loading');
    expect(screen.queryByRole('button', { name: /Accepted passes/ })).toBeNull();
    act(() => done());
    await screen.findByRole('button', { name: /Accepted passes/ });
    expect(screen.queryByTestId('op-accepted-strip')).toBeNull();
    expect(stack()).toHaveTextContent('Accepted passes · 3');
  });

  it('shows a quiet strip when the feed fails, and a press tries again', async () => {
    installAccepted(NAMES, true);
    view();
    await waitFor(() =>
      expect(screen.getByTestId('op-accepted-strip')).toHaveTextContent('not loaded'),
    );
    installAccepted(NAMES);
    fireEvent.click(screen.getByTestId('op-accepted-strip'));
    await screen.findByRole('button', { name: /Accepted passes/ });
  });
});
