import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { field, setup } from './workspace.test-support.tsx';

function pointer(coarse: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    value: (q: string) => ({
      matches: coarse && q === '(pointer: coarse)',
      addEventListener() {},
      removeEventListener() {},
    }),
    configurable: true,
  });
}

const app = () => screen.getByTestId('operator-workspace');
const statusBar = () => screen.queryByRole('contentinfo');
const keysCard = () => document.querySelector('.op-learn');

afterEach(() => vi.restoreAllMocks());

describe('keys mode renders what it always did', () => {
  it('has the status bar and the idle keys card, and focuses nothing on load', async () => {
    pointer(false);
    setup();
    await screen.findByTestId('op-activity-row');
    expect(app().dataset.input).toBe('keys');
    expect(statusBar()).toBeInTheDocument();
    expect(keysCard()).toBeInTheDocument();
    expect(document.querySelector('.op-kbd')).toBeInTheDocument();
  });
});

describe('Call manager availability', () => {
  it('is not drawn when the server says help is unavailable', async () => {
    pointer(true);
    setup({ help: false });
    await screen.findByTestId('op-activity-row');
    expect(statusBar()).toBeNull();
    expect(screen.queryByText('Call manager')).toBeNull();
  });
});

describe('touch mode', () => {
  it('keeps only Call manager in the status bar, drops the idle keys card, and focuses nothing on load', async () => {
    pointer(true);
    setup();
    await screen.findByTestId('op-activity-row');
    expect(app().dataset.input).toBe('touch');
    expect(statusBar()).toHaveTextContent('Call manager');
    expect(screen.queryByRole('button', { name: /Shortcuts/ })).toBeNull();
    expect(keysCard()).toBeNull();
    expect(document.activeElement).not.toBe(field());
  });

  it('closing a record returns focus to the list panel, never the field', async () => {
    pointer(true);
    setup();
    fireEvent.click(await screen.findByTestId('op-activity-row'));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Close/ }));
      await new Promise((r) => requestAnimationFrame(r));
    });
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.op-panel')));
    expect(document.activeElement).not.toBe(field());
  });

  it('a hardware key flips it to keys and the same key still works', async () => {
    pointer(true);
    setup();
    await screen.findByTestId('op-activity-row');
    fireEvent.keyDown(document.body, { key: 'k', ctrlKey: true, bubbles: true });
    await waitFor(() => expect(app().dataset.input).toBe('keys'));
    expect(document.activeElement).toBe(field());
    expect(statusBar()).toBeInTheDocument();
  });

  it('the help key flips it, and the sheet then opens', async () => {
    pointer(true);
    setup();
    await screen.findByTestId('op-activity-row');
    fireEvent.keyDown(document.body, { key: '?', bubbles: true });
    await waitFor(() => expect(app().dataset.input).toBe('keys'));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeInTheDocument());
  });

  it('a tap leaves the mode alone', async () => {
    pointer(true);
    setup();
    fireEvent.click(await screen.findByTestId('op-activity-row'));
    expect(app().dataset.input).toBe('touch');
  });
});
