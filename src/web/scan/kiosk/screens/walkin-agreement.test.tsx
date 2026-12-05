import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { TERMS, WAIVER } from '../fixtures.test-support.ts';
import { emptyDraft } from '../reduce-walkin.ts';
import { WalkinAgreement } from './walkin-agreement.tsx';

afterEach(cleanup);

describe('WalkinAgreement', () => {
  it('an agreement shows its words and one I agree box', () => {
    const dispatch = vi.fn();
    render(<WalkinAgreement text={TERMS} draft={emptyDraft()} keys={null} dispatch={dispatch} />);
    expect(screen.getByTestId('kiosk-walkin-text')).toHaveTextContent('Wear your badge.');
    expect(screen.queryByTestId('kiosk-signature')).toBeNull();
    expect(screen.queryByTestId('kiosk-walkin-minor')).toBeNull();
    const agree = screen.getByRole('checkbox', { name: KIOSK_COPY.walkIn.agree });
    expect(agree).toBe(screen.getByTestId('kiosk-walkin-agree'));
    expect(agree).not.toBeChecked();
    expect(agree.className).toMatch(/(^| )size-11( |$)/);
    fireEvent.click(agree);
    expect(dispatch).toHaveBeenCalledWith({
      type: 'walkInSign',
      versionId: 'v-terms',
      patch: { agreed: true },
    });
  });

  it('a waiver asks for the typed name and a signature', () => {
    const dispatch = vi.fn();
    render(
      <WalkinAgreement
        text={{ ...WAIVER, minors: 'none' }}
        draft={emptyDraft()}
        keys={null}
        dispatch={dispatch}
      />,
    );
    expect(screen.getByTestId('kiosk-signature')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('kiosk-walkin-typed'), { target: { value: 'Ada' } });
    expect(dispatch).toHaveBeenCalledWith({
      type: 'walkInSign',
      versionId: 'v-waiver',
      patch: { typedName: 'Ada' },
    });
    expect(screen.queryByTestId('kiosk-walkin-minor')).toBeNull();
  });

  it('each waiver gets its own canvas, so one text never keeps another ink', () => {
    const dispatch = vi.fn();
    const b = { ...WAIVER, versionId: 'v-waiver-b', minors: 'none' as const };
    const { rerender } = render(
      <WalkinAgreement
        text={{ ...WAIVER, minors: 'none' }}
        draft={emptyDraft()}
        keys={null}
        dispatch={dispatch}
      />,
    );
    const first = screen.getByTestId('kiosk-signature');
    rerender(<WalkinAgreement text={b} draft={emptyDraft()} keys={null} dispatch={dispatch} />);
    expect(screen.getByTestId('kiosk-signature')).not.toBe(first);
  });

  it('a guardian text offers the minor, and the minor name only when on', () => {
    const dispatch = vi.fn();
    const draft = emptyDraft();
    const { rerender } = render(
      <WalkinAgreement text={WAIVER} draft={draft} keys={null} dispatch={dispatch} />,
    );
    expect(screen.queryByTestId('kiosk-walkin-minor-name')).toBeNull();
    fireEvent.click(screen.getByTestId('kiosk-walkin-minor'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'walkInMinor', patch: { on: true } });
    rerender(
      <WalkinAgreement
        text={WAIVER}
        draft={{ ...draft, minor: { on: true, name: '' } }}
        keys={null}
        dispatch={dispatch}
      />,
    );
    fireEvent.change(screen.getByTestId('kiosk-walkin-minor-name'), { target: { value: 'Byron' } });
    expect(dispatch).toHaveBeenCalledWith({ type: 'walkInMinor', patch: { name: 'Byron' } });
  });
});
