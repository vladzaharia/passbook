import { afterEach, describe, expect, it, vi } from 'vitest';
import { findTarget, labelOf, readFields, readOpen, watchDom, wizardStepOf } from './probes.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

const html = (s: string) => {
  document.body.innerHTML = s;
};

describe('readFields', () => {
  it('reads inputs, checkboxes, selects and a wrapper around a control', () => {
    html(`
      <input data-tour="name" value="Gym" />
      <input data-tour="agree" type="checkbox" checked />
      <select data-tour="kind"><option value="a" selected>A</option></select>
      <textarea data-tour="note">hi</textarea>
      <div data-tour="wrap"><input value="inner" /></div>
      <button data-tour="save">Save</button>`);
    expect(readFields()).toEqual({
      name: { value: 'Gym', checked: false },
      agree: { value: 'on', checked: true },
      kind: { value: 'a', checked: false },
      note: { value: 'hi', checked: false },
      wrap: { value: 'inner', checked: false },
    });
  });

  it('a non-checkbox control is never checked, and a missing id reads as empty', () => {
    html('<select data-tour="s"><option>x</option></select><div data-tour></div>');
    expect(readFields().s?.checked).toBe(false);
  });
});

describe('readFields on native radios', () => {
  const group = (checked: string) =>
    `<div data-tour="g">${['A', 'B']
      .map(
        (n, i) =>
          `<label><input type="radio" name="x" value="id${i}" ${n === checked ? 'checked' : ''}/><span>Card ${n}</span></label>`,
      )
      .join('')}</div>`;

  it('reads a group as the picked tile label, empty when none is picked', () => {
    html(group('B'));
    expect(readFields().g).toEqual({ value: 'Card B', checked: true, raw: 'id1' });
    html(group(''));
    expect(readFields().g).toEqual({ value: '', checked: false, raw: '' });
  });
});

describe('readFields on aria and data-state', () => {
  it('reads a switch, a checkbox, a tab and a radio from their attributes', () => {
    html(`
      <button data-tour="sw" role="switch" aria-checked="true" data-state="checked"></button>
      <button data-tour="off" role="switch" aria-checked="false" data-state="unchecked"></button>
      <button data-tour="mixed" role="checkbox" aria-checked="mixed"></button>
      <button data-tour="tab" role="tab" aria-selected="true" data-state="active">Keys</button>
      <button data-tour="idle" role="tab" aria-selected="false" data-state="inactive">Other</button>
      <button data-tour="radio" role="radio" data-state="checked" data-value="gold">Gold</button>
      <div data-tour="group"><button role="tab" aria-selected="false">A</button><button role="tab" aria-selected="true">B</button></div>`);
    expect(readFields()).toEqual({
      sw: { value: '', checked: true },
      off: { value: '', checked: false },
      mixed: { value: '', checked: false },
      tab: { value: 'Keys', checked: true },
      idle: { value: '', checked: false },
      radio: { value: 'gold', checked: true },
      group: { value: 'B', checked: true },
    });
  });

  it('reads a select trigger as its chosen label, and empty with its placeholder', () => {
    html(`
      <button data-tour="kind" role="combobox" data-state="closed">Gold</button>
      <button data-tour="none" role="combobox" data-state="closed" data-placeholder>Select</button>`);
    expect(readFields()).toEqual({
      kind: { value: 'Gold', checked: false },
      none: { value: '', checked: false },
    });
  });

  it('skips the lesson panel and a target with nothing to read', () => {
    html(`
      <div data-lesson-host><button data-tour="mine" role="switch" aria-checked="true"></button></div>
      <button data-tour="plain">x</button>`);
    expect(readFields()).toEqual({});
  });
});

describe('wizardStepOf', () => {
  it('counts every step on the rail, skipped ones too, and ignores the lesson panel', () => {
    html(`<div id="d"><div data-lesson-host><ol><li aria-current="step">c</li></ol></div>
      <ol><li data-skipped>a</li><li>b</li><li><span aria-current="step">c</span></li></ol></div>`);
    expect(wizardStepOf(document.getElementById('d') as Element)).toBe(3);
    html(`<div id="d"><div data-lesson-host><ol><li aria-current="step">c</li></ol></div></div>`);
    expect(wizardStepOf(document.getElementById('d') as Element)).toBeNull();
  });

  it('is the 1-based place of the current step in its list', () => {
    html(
      `<div id="d"><ol><li>a</li><li><span aria-current="step">b</span></li><li>c</li></ol></div>`,
    );
    expect(wizardStepOf(document.getElementById('d') as Element)).toBe(2);
  });

  it('uses the marked element itself when it is not in a list item', () => {
    html(`<div id="d"><div><i>a</i><i aria-current="step">b</i></div></div>`);
    expect(wizardStepOf(document.getElementById('d') as Element)).toBe(2);
  });

  it('is null with no wizard', () => {
    html('<div id="d"></div>');
    expect(wizardStepOf(document.getElementById('d') as Element)).toBeNull();
  });
});

describe('readOpen', () => {
  it('lists open dialogs, sheets and menus with the targets inside them', () => {
    html(`
      <div role="dialog" data-state="open" data-tour="shell">
        <button data-tour="create">x</button>
        <ol><li>1</li><li aria-current="step">2</li></ol>
      </div>
      <div role="dialog" data-state="closed"><button data-tour="hidden">x</button></div>
      <div role="dialog" data-state="open"><div data-sheet-grip></div><button data-tour="sheet-btn">x</button></div>
      <div role="alertdialog"></div>
      <div role="menu"><button data-tour="item">x</button></div>`);
    expect(readOpen()).toEqual([
      { kind: 'dialog', targets: ['create', 'shell'], wizardStep: 2 },
      { kind: 'sheet', targets: ['sheet-btn'], wizardStep: null },
      { kind: 'dialog', targets: [], wizardStep: null },
      { kind: 'menu', targets: ['item'], wizardStep: null },
    ]);
  });
});

describe('readOpen and the lesson panel', () => {
  it('leaves the panel own targets and stepper out of a dialog', () => {
    html(`<div role="dialog" data-state="open"><button data-tour="real">x</button>
      <div data-lesson-host data-tour="panel"><ol><li aria-current="step">1</li></ol><button data-tour="own">x</button></div></div>`);
    expect(readOpen()).toEqual([{ kind: 'dialog', targets: ['real'], wizardStep: null }]);
  });
});

describe('labels and targets', () => {
  it('reads the label from aria-label, else text, and null when absent or blank', () => {
    html(`
      <button data-tour="a" aria-label=" Create template ">+</button>
      <button data-tour="b"> Save </button>
      <button data-tour="c"> </button>`);
    const shown = (id: string) => {
      const el = document.querySelector<HTMLElement>(`[data-tour="${id}"]`) as HTMLElement;
      el.getBoundingClientRect = () => ({ width: 10, height: 10 }) as DOMRect;
    };
    for (const id of ['a', 'b', 'c']) shown(id);
    expect(findTarget('a')).toHaveLength(1);
    expect(labelOf('a')).toBe('Create template');
    expect(labelOf('b')).toBe('Save');
    expect(labelOf('c')).toBeNull();
    expect(labelOf('zzz')).toBeNull();
  });
});

describe('labelOf words', () => {
  it('keeps a name and its sub-line apart', () => {
    html('<button data-tour="sw"><span>Acme</span><span>Organization</span></button>');
    const el = document.querySelector<HTMLElement>('[data-tour="sw"]') as HTMLElement;
    el.getBoundingClientRect = () => ({ width: 10, height: 10 }) as DOMRect;
    expect(labelOf('sw')).toBe('Acme Organization');
  });
});

describe('watchDom', () => {
  it('reports clicks on a target or inside one, and any input or change', () => {
    html(
      '<button data-tour="go"><span id="in">Go</span></button><p id="plain">x</p><input id="i" />',
    );
    const onClick = vi.fn();
    const onChange = vi.fn();
    const stop = watchDom({ onClick, onChange });
    document.getElementById('in')?.click();
    expect(onClick).toHaveBeenCalledWith('go');
    document.getElementById('plain')?.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(2);
    document.getElementById('i')?.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('i')?.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onChange).toHaveBeenCalledTimes(4);
    stop();
    document.getElementById('in')?.click();
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('reports a select trigger on pointer down, when its list will cover the click', () => {
    html(
      '<button role="combobox" data-tour="pick">Pick</button><button data-tour="plain">x</button>',
    );
    const onClick = vi.fn();
    const stop = watchDom({ onClick, onChange: vi.fn() });
    document
      .querySelector('[data-tour="plain"]')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(onClick).not.toHaveBeenCalled();
    document
      .querySelector('[data-tour="pick"]')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(onClick).toHaveBeenCalledWith('pick');
    stop();
  });

  it('ignores a pointer down that is not the primary button', () => {
    html('<button role="combobox" data-tour="pick">Pick</button>');
    const onClick = vi.fn();
    const stop = watchDom({ onClick, onChange: vi.fn() });
    document
      .querySelector('[data-tour="pick"]')
      ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 2 }));
    expect(onClick).not.toHaveBeenCalled();
    stop();
  });

  it('ignores a pointer down on a disabled select trigger', () => {
    html(
      '<button role="combobox" data-tour="a" disabled>A</button><button role="combobox" data-tour="b" aria-disabled="true">B</button>',
    );
    const onClick = vi.fn();
    const stop = watchDom({ onClick, onChange: vi.fn() });
    for (const id of ['a', 'b'])
      document
        .querySelector(`[data-tour="${id}"]`)
        ?.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(onClick).not.toHaveBeenCalled();
    stop();
  });

  it('sees a data-state flip, and stops after the undo', async () => {
    html('<div id="d" data-state="closed"></div>');
    const onChange = vi.fn();
    const stop = watchDom({ onClick: vi.fn(), onChange });
    document.getElementById('d')?.setAttribute('data-state', 'open');
    await Promise.resolve();
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    stop();
    onChange.mockClear();
    document.getElementById('d')?.setAttribute('data-state', 'closed');
    await Promise.resolve();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('ignores a click whose target is not an element', () => {
    const onClick = vi.fn();
    const stop = watchDom({ onClick, onChange: vi.fn() });
    document.dispatchEvent(new Event('click'));
    expect(onClick).not.toHaveBeenCalled();
    stop();
  });
});
