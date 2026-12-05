import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installAccepted } from '../../accepted/demo-source.ts';
import { setAcceptedSource } from '../../accepted/source.ts';
import { RING_TARGET, ringAction } from '../../practice-ui/coach-ring.tsx';
import { setup } from '../workspace/workspace.test-support.tsx';

const stack = () => screen.getByTestId('op-accepted-stack');

describe('Accepted passes on the Desk', () => {
  beforeEach(() => installAccepted(['Members', 'Day pass']));
  afterEach(() => setAcceptedSource(null));

  it('sits on the console and Esc closes the panel, leaving the open record', async () => {
    setup();
    fireEvent.click(await screen.findByTestId('op-activity-row'));
    await waitFor(() => expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument());
    fireEvent.click(await screen.findByRole('button', { name: /Accepted passes/ }));
    await screen.findByTestId('op-accepted-panel');
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape', bubbles: true });
    expect(screen.queryByTestId('op-accepted-panel')).toBeNull();
    // The record is still there: Esc was the panel's.
    expect(screen.getByRole('button', { name: /^Close/ })).toBeInTheDocument();
  });

  it('the coach rings the stack, the Email form and the close button', async () => {
    setup();
    await screen.findByTestId('op-activity-row');
    const clear = ringAction('open_accepted');
    expect(stack().querySelector('[data-show-me="true"]')).not.toBeNull();
    clear();
    fireEvent.click(await screen.findByRole('button', { name: /Accepted passes/ }));
    await screen.findByTestId('op-accepted-panel');
    for (const action of ['show_form', 'close_panel']) {
      expect(RING_TARGET[action]).toBeTruthy();
      const off = ringAction(action);
      expect(document.querySelectorAll('[data-show-me="true"]')).toHaveLength(1);
      off();
    }
  });
});
