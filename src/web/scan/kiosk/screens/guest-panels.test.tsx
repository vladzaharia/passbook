import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KioskView } from '../../../../shared/contracts/scan-kiosk.ts';
import { PANEL_CASES } from '../../visual-kiosk.tsx';
import { CONFIG, fresh, run, T0 } from '../fixtures.test-support.ts';
import { reduce } from '../reduce-flow.ts';
import type { KioskEffect, KioskEvent, KioskInput, KioskState } from '../types.ts';
import { KioskStage } from './kiosk-stage.tsx';
import { KIOSK_PANELS } from './panels.ts';

const cam = vi.hoisted(() => ({
  emit: null as null | ((r: { method: string; code: string }) => void),
}));
vi.mock('../../camera/controller.ts', () => ({
  createCamera: (_v: unknown, _f: unknown, emit: (r: { method: string; code: string }) => void) => {
    cam.emit = emit;
    return { start: () => undefined, stop: () => undefined };
  },
}));

const brand = { name: 'Rain City Fit', logoUrl: null };
const effects: KioskEffect[] = [];
const reads: string[] = [];
let clockNow = T0;

/** The real reducer behind the real stage: what the controller does, minus the network. */
function Harness({ initial }: { initial: KioskState }) {
  const [state, setState] = useState(initial);
  const controller = {
    dispatch(input: KioskInput) {
      setState((s) => {
        const step = reduce(s, { ...input, now: clockNow } as KioskEvent);
        effects.push(...step.effects);
        return step.state;
      });
    },
    read(code: string) {
      reads.push(code);
      controller.dispatch({ type: 'scan', code, method: 'camera' });
    },
  };
  return <KioskStage state={state} controller={controller} brand={brand} panels={KIOSK_PANELS} />;
}

const mount = (initial: KioskState) => {
  effects.length = 0;
  reads.length = 0;
  clockNow = T0;
  return render(<Harness initial={initial} />);
};
const open = (id: string) =>
  fireEvent.click(document.querySelector(`[data-action="${id}"]`) as Element);
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const view = (v: KioskView): KioskState => ({
  ...fresh(),
  screen: { s: 'view', view: v, since: T0, picked: [], via: 'lookup' },
});
const MAYA = { handle: 'h1', firstName: 'Maya', serialTail: '42' };
const RAJ = { handle: 'h2', firstName: 'Raj', serialTail: '07' };

afterEach(cleanup);

describe('guest panels', () => {
  it('Find me composes last name and four digits, and waits for both', () => {
    mount(fresh());
    open('findMe');
    const go = screen.getByTestId('kiosk-lookup-go') as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    type('Last name', 'Van Dyke');
    type('Last 4 of phone', '01a42x9');
    expect((screen.getByLabelText('Last 4 of phone') as HTMLInputElement).value).toBe(
      '\u2022\u2022\u2022\u2022',
    );
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    expect(effects).toContainEqual(
      expect.objectContaining({
        t: 'lookup',
        kind: 'name_phone',
        value: 'Van Dyke 0142',
        direction: null,
      }),
    );
  });

  it('Leaving sends the out direction and Use email switches the kind', () => {
    mount(fresh());
    open('leaving');
    expect(screen.getByRole('heading', { name: 'Leaving?' })).toBeTruthy();
    fireEvent.click(screen.getByTestId('kiosk-lookup-kind'));
    type('Email', 'maya@example.com');
    fireEvent.click(screen.getByTestId('kiosk-lookup-go'));
    expect(effects).toContainEqual(
      expect.objectContaining({ t: 'lookup', kind: 'email', direction: 'out' }),
    );
  });

  it('the code panel takes eight characters of the QuadCode alphabet and sends the code', () => {
    mount(fresh());
    open('code');
    const input = document.querySelector('#kiosk-code-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'k7h-2m9x-ce' } });
    expect(input.value).toBe('K7H2M9XC');
    fireEvent.click(screen.getByTestId('kiosk-code-go'));
    expect(effects).toContainEqual(expect.objectContaining({ t: 'code', code: 'K7H2M9XC' }));
  });

  it('inputs refuse autofill, correction and suggestions', () => {
    mount(fresh());
    open('findMe');
    for (const el of document.querySelectorAll('.kpanel input')) {
      expect(el.getAttribute('autocomplete')).toBe('off');
      expect(el.getAttribute('autocorrect')).toBe('off');
      expect(el.getAttribute('spellcheck')).toBe('false');
    }
    fireEvent.click(screen.getByTestId('kiosk-panel-back'));
    open('code');
    const code = document.querySelector('.kpanel input') as HTMLInputElement;
    expect(code.getAttribute('autocomplete')).toBe('off');
    expect(code.getAttribute('autocorrect')).toBe('off');
  });

  it('writes nothing to storage while the guest types', () => {
    const local = vi.spyOn(Storage.prototype, 'setItem');
    mount(fresh());
    open('findMe');
    type('Last name', 'Alvarez');
    type('Last 4 of phone', '0142');
    fireEvent.click(screen.getByTestId('kiosk-lookup-go'));
    fireEvent.click(screen.getByTestId('kiosk-panel-back'));
    open('code');
    fireEvent.change(document.querySelector('#kiosk-code-input') as Element, {
      target: { value: 'K7H2M9XC' },
    });
    expect(local).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    local.mockRestore();
  });

  it('Back wipes what was typed: the next open is empty', () => {
    mount(fresh());
    open('findMe');
    type('Last name', 'Alvarez');
    fireEvent.click(screen.getByTestId('kiosk-panel-back'));
    expect(document.querySelector('.kpanel')).toBeNull();
    open('findMe');
    expect((screen.getByLabelText('Last name') as HTMLInputElement).value).toBe('');
  });

  it('the idle reset wipes the panel and what was typed', () => {
    const typed: KioskState = {
      ...fresh(),
      screen: {
        s: 'lookup',
        kind: 'name_phone',
        direction: null,
        value: 'Alvarez 0142',
        busy: false,
        missed: false,
      },
    };
    const { state } = run(typed, [[T0 + (CONFIG.idle.resetS + 1) * 1000, { type: 'tick' }]]);
    expect(state.screen.s).toBe('home');
    mount(state);
    expect(document.querySelector('.kpanel')).toBeNull();
    expect(document.body.textContent).not.toContain('Alvarez');
  });

  it('a missed lookup says it once, with no detail, and Try again clears the form', () => {
    mount({
      ...fresh(),
      screen: {
        s: 'lookup',
        kind: 'name_phone',
        direction: null,
        value: 'Alvarez 0142',
        busy: false,
        missed: true,
      },
    });
    expect(screen.getByRole('alert').textContent).toBe("We couldn't find you");
    expect(screen.getByRole('alert').textContent).not.toMatch(/alvarez|0142/i);
    fireEvent.click(screen.getByText('Try again'));
    expect((screen.getByLabelText('Last name') as HTMLInputElement).value).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a lookup that found nobody ends on the desk slate with no name, reason or id', () => {
    mount(view({ screen: 'choose', rows: [] }));
    expect(document.querySelector('.kpanel')).toBeNull();
    expect(screen.getByTestId('kiosk-done')).toBeTruthy();
    expect(document.querySelector('[data-kiosk-screen]')?.textContent).not.toMatch(/\d{2}/);
  });

  it('one match asks "Is this you?" and Yes sends only the handle', () => {
    mount(view({ screen: 'choose', rows: [MAYA] }));
    expect(screen.getByRole('heading', { name: 'Is this you?' })).toBeTruthy();
    expect(document.querySelector('.kpanel')?.textContent).toContain('Pass ••42');
    fireEvent.click(screen.getByTestId('kiosk-yes'));
    expect(effects).toEqual([{ t: 'confirm', epoch: 0, handles: ['h1'] }]);
  });

  it('several matches list first names and a tap confirms that one only', () => {
    mount(view({ screen: 'choose', rows: [MAYA, RAJ] }));
    const rows = screen.getAllByTestId('kiosk-row');
    expect(rows.map((r) => r.textContent)).toEqual(['MayaPass ••42', 'RajPass ••07']);
    fireEvent.click(rows[1] as Element);
    expect(effects).toEqual([{ t: 'confirm', epoch: 0, handles: ['h2'] }]);
  });

  it('a partial group ticks up to the room and confirms the ticked handles', () => {
    const third = { handle: 'h3', firstName: 'Ana', serialTail: '91' };
    mount(view({ screen: 'partial', room: 2, rows: [MAYA, RAJ, third] }));
    const rows = screen.getAllByTestId('kiosk-row');
    for (const r of rows) fireEvent.click(r);
    expect(rows.filter((r) => r.getAttribute('aria-pressed') === 'true')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('kiosk-confirm'));
    expect(effects).toEqual([{ t: 'confirm', epoch: 0, handles: ['h1', 'h2'] }]);
  });

  it('a pass scanned while a panel is open interrupts it and is read', () => {
    mount(fresh());
    open('findMe');
    type('Last name', 'Alvarez');
    act(() => cam.emit?.({ method: 'camera', code: 'PASS-1' }));
    expect(reads).toEqual(['PASS-1']);
    expect(document.querySelector('.kpanel')).toBeNull();
    expect(effects).toContainEqual(expect.objectContaining({ t: 'scan', code: 'PASS-1' }));
    expect(document.body.textContent).not.toContain('Alvarez');
  });

  it('every panel case renders a panel or a slate', () => {
    for (const [name, make] of Object.entries(PANEL_CASES)) {
      const { container, unmount } = render(
        <KioskStage
          state={make()}
          controller={{ dispatch: () => undefined, read: () => undefined }}
          brand={brand}
          panels={KIOSK_PANELS}
        />,
      );
      expect(container.querySelector('.kpanel, [data-kiosk-screen]'), name).not.toBeNull();
      unmount();
    }
  });
});
