import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dialogOpen, focusAfterClose, restOnLoad, settleFocus, settleFocusSoon } from './focus.ts';

describe('dialogOpen', () => {
  it.each([
    ['dialog', <div key="a" role="dialog" data-state="open" />],
    ['alert dialog', <div key="b" role="alertdialog" />],
    ['menu', <div key="c" role="menu" data-state="open" />],
    ['listbox of a select', <div key="d" role="listbox" data-state="open" />],
  ])('is true with an open %s (L6)', (_name, element) => {
    const { unmount } = render(element);
    expect(dialogOpen()).toBe(true);
    unmount();
    expect(dialogOpen()).toBe(false);
  });

  it('leaves the search results listbox alone: it has no open state', () => {
    const { unmount } = render(<div role="listbox" />);
    expect(dialogOpen()).toBe(false);
    unmount();
  });
});

describe('settleFocus', () => {
  const page = (heading = true) => (
    <>
      <input aria-label="Field" data-operator-search defaultValue="mar" />
      <section data-operator-record>{heading ? <h2 data-operator-heading>Mara</h2> : null}</section>
      <button type="button">Next</button>
    </>
  );

  it('goes to the target first', () => {
    const { getByText } = render(page());
    expect(settleFocus(getByText('Next'))).toBe(true);
    expect(document.activeElement).toBe(getByText('Next'));
  });

  it('falls back to the record heading, then to the field with its text selected', () => {
    const { getByLabelText, getByRole, rerender } = render(page());
    settleFocus(null);
    expect(document.activeElement).toBe(getByRole('heading'));
    rerender(<input aria-label="Field" data-operator-search defaultValue="mar" />);
    settleFocus(null);
    const field = getByLabelText('Field') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
  });

  it('never leaves focus on the body', () => {
    render(<button type="button">Gone</button>);
    expect(settleFocus(null)).toBe(false);
  });

  it('closing a record opened from search selects the query', () => {
    const { getByLabelText } = render(page(false));
    focusAfterClose('search');
    const field = getByLabelText('Field') as HTMLInputElement;
    expect(document.activeElement).toBe(field);
    expect(field.selectionEnd).toBe(3);
  });

  it('waits two frames for a target that mounts late, then falls back', () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const { getByLabelText } = render(
      <input aria-label="Field" data-operator-search defaultValue="mar" />,
    );
    let late: HTMLElement | null = null;
    settleFocusSoon(() => late, 2);
    frames.shift()?.(0);
    late = document.createElement('button');
    document.body.append(late);
    frames.shift()?.(0);
    expect(document.activeElement).toBe(late);
    settleFocusSoon(() => null, 2);
    frames.shift()?.(0);
    frames.shift()?.(0);
    expect(document.activeElement).toBe(getByLabelText('Field'));
    raf.mockRestore();
  });

  it('a rest on load does not take focus the operator placed in the meantime', () => {
    const frames: FrameRequestCallback[] = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    const { getByLabelText } = render(
      <div>
        <input aria-label="Field" data-operator-search defaultValue="mar" />
        <h2 data-operator-record>Idle</h2>
      </div>,
    );
    (document.activeElement as HTMLElement | null)?.blur();
    restOnLoad(false);
    (getByLabelText('Field') as HTMLInputElement).focus();
    frames.shift()?.(0);
    frames.shift()?.(0);
    expect(document.activeElement).toBe(getByLabelText('Field'));
    raf.mockRestore();
  });
});
