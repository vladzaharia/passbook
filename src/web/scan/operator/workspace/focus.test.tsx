import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  dialogOpen,
  focusAfterBack,
  focusAfterClose,
  focusOutOfCovered,
  leaveField,
  restOnLoad,
  settleFocus,
  settleFocusSoon,
} from './focus.ts';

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

describe('compact focus', () => {
  const list = (
    <>
      <input aria-label="Field" data-operator-search defaultValue="mar" />
      <div className="op-panel">
        <div data-row-key="a">
          <button type="button" data-roving>
            Row A
          </button>
        </div>
        <div data-row-key="b">
          <button type="button" data-roving>
            Row B
          </button>
        </div>
      </div>
      <section data-operator-record>
        <h2 data-operator-heading>Mara</h2>
      </section>
    </>
  );

  it('Back returns to the opener row', () => {
    const { getByText } = render(list);
    focusAfterBack('b');
    expect(document.activeElement).toBe(getByText('Row B'));
  });

  it('Back from a search returns to the field on keys, the first row on touch', () => {
    const { getByLabelText, getByText } = render(list);
    focusAfterBack('search');
    expect(document.activeElement).toBe(getByLabelText('Field'));
    focusAfterBack('search', true);
    expect(document.activeElement).toBe(getByText('Row A'));
  });

  it('Back with no opener row takes the first row, else the panel on touch, never the body', () => {
    const { getByText, rerender } = render(list);
    focusAfterBack('gone');
    expect(document.activeElement).toBe(getByText('Row A'));
    rerender(
      <>
        <input aria-label="Field" data-operator-search />
        <div className="op-panel" />
      </>,
    );
    focusAfterBack(null, true);
    expect(document.activeElement).toHaveClass('op-panel');
    focusAfterBack(null);
    expect(document.activeElement).toHaveAttribute('data-operator-search');
  });

  it('leaving the field goes to the first row', () => {
    const { getByLabelText, getByText } = render(list);
    getByLabelText('Field').focus();
    leaveField();
    expect(document.activeElement).toBe(getByText('Row A'));
  });

  it('focus inside a covered pane moves to the heading, else the field, else the first row on touch', () => {
    const page = (front: 'list' | 'record') => (
      <>
        <input aria-label="Field" data-operator-search />
        <div className="op-panel" inert={front === 'record'}>
          <div data-row-key="a">
            <button type="button" data-roving>
              Row A
            </button>
          </div>
        </div>
        <section data-operator-record inert={front === 'list'}>
          <h2 data-operator-heading tabIndex={-1}>
            Mara
          </h2>
        </section>
      </>
    );
    const { getByText, getByLabelText, getByRole, rerender } = render(page('record'));
    getByText('Row A').focus();
    focusOutOfCovered('record');
    expect(document.activeElement).toBe(getByRole('heading'));
    rerender(page('list'));
    focusOutOfCovered('list');
    expect(document.activeElement).toBe(getByLabelText('Field'));
    getByRole('heading').focus();
    focusOutOfCovered('list', true);
    expect(document.activeElement).toBe(getByText('Row A'));
  });

  it('focus that is fine is left alone', () => {
    const { getByText } = render(list);
    getByText('Row B').focus();
    focusOutOfCovered('record');
    expect(document.activeElement).toBe(getByText('Row B'));
  });
});
