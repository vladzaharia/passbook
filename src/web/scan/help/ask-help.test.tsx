import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { AskHelp } from './ask-help.tsx';
import { req } from './help-store.test-support.ts';
import { type AskStage, type RequesterHelp, stageOf } from './requester.ts';

const show = (stage: AskStage) => {
  const help: RequesterHelp = { stage, busy: false, ask: vi.fn(), cancel: vi.fn() };
  const onPin = vi.fn();
  render(<AskHelp help={help} onPin={onPin} />);
  return { help, onPin };
};
const of = (state: Parameters<typeof req>[0], rang: number | null = 1) =>
  stageOf(req(state), null, rang);

describe('the requester tray states', () => {
  it('offers Ask remotely and sends the ask', () => {
    const { help } = show({ s: 'idle' });
    fireEvent.click(screen.getByRole('button', { name: 'Ask remotely' }));
    expect(help.ask).toHaveBeenCalledOnce();
  });

  it('waiting shows the line and Cancel request, and Cancel cancels', () => {
    const { help } = show(of({ state: 'open' }));
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for a Greenlight');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(help.cancel).toHaveBeenCalledOnce();
  });

  it('claimed still allows Cancel', () => {
    show(of({ state: 'claimed' }));
    expect(screen.getByRole('status')).toHaveTextContent('A manager is coming');
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeEnabled();
  });

  it('approved is redeeming, with no actions; used is Approved', () => {
    const { unmount } = render(<div />);
    unmount();
    show(of({ state: 'approved' }));
    expect(screen.getByRole('status')).toHaveTextContent('Approved. Finishing.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('used reads Approved', () => {
    show(of({ state: 'used' }));
    expect(screen.getByRole('status')).toHaveTextContent(/^Approved$/);
  });

  it('denied names the preset reason and offers the PIN, not Ask again', () => {
    const { onPin } = show(of({ state: 'denied', denyReason: 'see_desk' }));
    expect(screen.getByRole('status')).toHaveTextContent('Denied. See the desk');
    expect(screen.queryByRole('button', { name: 'Ask again' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Enter PIN' }));
    expect(onPin).toHaveBeenCalledOnce();
  });

  it('expired, and a lapsed grant, offer Ask again and the PIN', () => {
    const { help } = show(of({ state: 'expired' }));
    expect(screen.getByRole('status')).toHaveTextContent('Request expired');
    fireEvent.click(screen.getByRole('button', { name: 'Ask again' }));
    expect(help.ask).toHaveBeenCalledOnce();
    expect(stageOf(req({ state: 'approved' }), { lapsed: true }, 1).s).toBe('expired');
  });

  it('cancelled reads Request cancelled', () => {
    show(of({ state: 'cancelled' }));
    expect(screen.getByRole('status')).toHaveTextContent('Request cancelled');
  });

  it('with no responder reached it hides Ask and Cancel and says to use the PIN', () => {
    show(of({ state: 'open' }, 0));
    expect(screen.getByTestId('scan-ask-none')).toHaveTextContent('No manager online. Use a PIN.');
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('networked approval on the requester', () => {
  it('Go to device shows who is coming over the ring', () => {
    const stage = of({ state: 'claimed', comingName: 'Maya R.', expiresAt: Date.now() + 120_000 });
    expect(stage).toMatchObject({ s: 'claimed', coming: { name: 'Maya R.' } });
    show(stage);
    expect(screen.getByTestId('scan-ask-coming')).toHaveTextContent('Maya R. is coming');
    expect(screen.getByTestId('scan-coming-ring')).toHaveTextContent(/^[12]:\d\d$/);
    expect(screen.getByRole('button', { name: 'Cancel request' })).toBeEnabled();
  });

  it('with nobody to ask and badges on, says a manager must come here', () => {
    const help: RequesterHelp = {
      stage: { s: 'none' },
      busy: false,
      ask: vi.fn(),
      cancel: vi.fn(),
    };
    render(<AskHelp help={help} onPin={vi.fn()} badges />);
    expect(screen.getByTestId('scan-ask-here')).toHaveTextContent(
      'Needs a Greenlight at this device',
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
});
