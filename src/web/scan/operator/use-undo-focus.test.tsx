import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useUndoFocus } from './use-undo-focus.ts';

let keep: () => void = () => undefined;
function Page({ band, touch = false }: { band: boolean; touch?: boolean }) {
  keep = useUndoFocus({ current: touch });
  return (
    <>
      <input aria-label="Field" data-operator-search defaultValue="mar" />
      {band ? <button type="button">Undo</button> : null}
      <button type="button">Elsewhere</button>
      <div className="op-panel" />
    </>
  );
}
const byText = (t: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === t) as HTMLElement;

afterEach(() => vi.restoreAllMocks());

describe('focus after Undo', () => {
  it('keys: settles once, on the field, when the band that held focus unmounts, with no frame loop', () => {
    const frame = vi.spyOn(window, 'requestAnimationFrame');
    const { rerender } = render(<Page band />);
    byText('Undo').focus();
    keep();
    rerender(<Page band={false} />);
    const field = document.querySelector('input') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(field.selectionEnd).toBe(3);
    expect(frame).not.toHaveBeenCalled();
  });

  it('keys: leaves focus alone when it was not in the band', () => {
    const { rerender } = render(<Page band />);
    byText('Elsewhere').focus();
    keep();
    rerender(<Page band={false} />);
    expect(document.activeElement).toBe(byText('Elsewhere'));
  });

  it('keys: does not take focus back from a click made after Undo', () => {
    const { rerender } = render(<Page band />);
    byText('Undo').focus();
    keep();
    byText('Elsewhere').focus();
    rerender(<Page band={false} />);
    expect(document.activeElement).toBe(byText('Elsewhere'));
  });

  it('touch: one frame, as on main', async () => {
    const { rerender } = render(<Page band touch />);
    byText('Undo').focus();
    keep();
    rerender(<Page band={false} touch />);
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(r));
    });
    expect(document.activeElement).toBe(document.querySelector('.op-panel'));
  });
});
