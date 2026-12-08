import { describe, expect, it } from 'vitest';
import { KIOSK_CASES, PANEL_CASES, WALKIN_CASES } from '../visual-kiosk.tsx';
import { CONFIG } from './fixtures.test-support.ts';
import { lobbyCue, padKeep, sceneLevelOf } from './scene-cue.ts';
import type { KioskState } from './types.ts';

const all = { ...KIOSK_CASES, ...PANEL_CASES, ...WALKIN_CASES };
const cueOf = (name: string, qr?: Parameters<typeof lobbyCue>[1]) =>
  lobbyCue((all[name] as () => KioskState)(), qr);

describe('lobbyCue', () => {
  it('maps each Lobby state per the addendum', () => {
    const want: Record<string, string> = {
      attract: 'rest',
      offline: 'rest',
      'offline-desk': 'desk',
      welcome: 'welcome',
      reward: 'welcome',
      goodbye: 'goodbye',
      'see-desk': 'desk',
      locked: 'busy',
      closed: 'sleep',
      paused: 'sleep',
      idle: 'busy',
      checking: 'busy',
      'help-raising': 'desk',
      'help-coming': 'desk',
      'help-nobody': 'desk',
      'help-admit': 'desk',
      'lookup-entry': 'busy',
      'code-entry': 'busy',
      'chooser-many': 'busy',
      'chooser-partial': 'busy',
      'walkin-details': 'busy',
      'walkin-welcome': 'rest',
    };
    for (const [name, cue] of Object.entries(want)) expect(cueOf(name).cue, name).toBe(cue);
  });

  it('help phases: raising and admit stay at the seat, onway is big, nobody is the desk pose', () => {
    expect(cueOf('help-raising').options.help?.phase).toBe('raising');
    expect(cueOf('help-admit').options.help?.phase).toBe('admit');
    expect(cueOf('help-coming').options.help?.phase).toBe('onway');
    expect(cueOf('help-nobody').options.help?.phase).toBe('nobody');
  });

  it('sleeps on a halt and a Back soon slate, and a halt beats the idle warning', () => {
    const idle = all.idle as () => KioskState;
    expect(lobbyCue({ ...idle(), halt: 'paused' }).cue).toBe('sleep');
    expect(lobbyCue({ ...idle(), halt: 'suspended' }).cue).toBe('sleep');
  });

  it('the handoff QR rests and looks at the box, with the box as a keep', () => {
    const qr = padKeep('code', { x: 100, y: 200, w: 160, h: 160 }, 24);
    expect(qr).toEqual({ kind: 'code', x: 76, y: 176, w: 208, h: 208 });
    const { cue, options } = cueOf('walkin-welcome', qr);
    expect(cue).toBe('rest');
    expect(options.look).toEqual(qr);
    expect(options.keeps).toEqual([qr]);
    expect(cueOf('walkin-welcome').options.look).toBeUndefined();
  });

  it('a repeat verdict replays through its id; the same state keeps the same id', () => {
    const w = all.welcome as () => KioskState;
    const a = lobbyCue(w());
    const b = lobbyCue(w());
    expect(a.options.id).toBeDefined();
    expect(b.options.id).toBe(a.options.id);
    const later = w();
    if (later.screen.s === 'view')
      expect(
        lobbyCue({ ...later, screen: { ...later.screen, since: later.screen.since + 5 } }).options
          .id,
      ).not.toBe(a.options.id);
  });

  it('never carries text: the options hold only phases, ids and boxes', () => {
    expect(JSON.stringify(cueOf('welcome'))).not.toMatch(/Maya/);
  });
});

describe('sceneLevelOf', () => {
  it('is off until the contract carries the field', () => {
    expect(sceneLevelOf(CONFIG)).toBe('off');
    expect(sceneLevelOf(null)).toBe('off');
  });
});
