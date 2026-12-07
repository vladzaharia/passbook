import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CustomerDisplaySettings } from '../../../shared/contracts/scan-customer-display.ts';
import { cueNfc, howtoOn, screenModules, sealOf } from './screen-wiring.tsx';

const info = {
  media: ['wallet', 'tag'],
  passes: [],
  more: 0,
  ways: ['camera', 'nfc'],
  liveCodeMark: false,
} as Parameters<typeof screenModules>[1];
const on = (kind: string, extra: object = {}) => ({ kind, on: true, position: 'auto', ...extra });
const settings = (modules: object[]) => ({ modules }) as unknown as CustomerDisplaySettings;
const draw = (node: ReturnType<typeof screenModules>) => render(<div>{node}</div>).container;

describe('screenModules', () => {
  it('draws nothing without settings or door info', () => {
    expect(screenModules(undefined, info)).toBeUndefined();
    expect(screenModules(settings([on('help')]), undefined)).toBeUndefined();
  });
  it('draws nothing when the list is empty or every module is off', () => {
    expect(screenModules(settings([]), info)).toBeUndefined();
    expect(screenModules(settings([{ ...on('help'), on: false }]), info)).toBeUndefined();
  });
  it('falls back to the defaults when the settings carry no list', () => {
    const c = draw(screenModules({} as CustomerDisplaySettings, info));
    expect(c.querySelector('.sm-acc')).not.toBeNull();
    expect(c.querySelector('.sm-how')).not.toBeNull();
  });
  it('puts start first and end last, and skips modules it has no data for', () => {
    const c = draw(
      screenModules(
        settings([
          on('howto', { position: 'end' }),
          on('hours'),
          on('accepted', { show: 'tiles' }),
          on('message', { text: 'First', position: 'start' }),
        ]),
        info,
      ),
    );
    const kids = [...c.querySelectorAll('.sm-stack > *')];
    expect(kids[0]?.textContent).toContain('First');
    expect(kids.at(-1)?.classList.contains('sm-how')).toBe(true);
    expect(kids).toHaveLength(3);
  });
  it('draws no empty tile: no media, no ways', () => {
    const none = { ...info, media: [], ways: [] } as typeof info;
    expect(screenModules(settings([on('accepted'), on('howto')]), none)).toBeUndefined();
  });
  it('shows pass art only for show art', () => {
    const withPass = {
      ...info,
      passes: [
        {
          key: 'a',
          name: 'Monthly',
          style: 'generic',
          colors: { bg: '#000', fg: '#fff', label: '#ccc' },
          art: { logoText: null },
        },
      ],
    } as Parameters<typeof screenModules>[1];
    const tiles = draw(screenModules(settings([on('accepted', { show: 'tiles' })]), withPass));
    expect(tiles.textContent).not.toContain('Monthly');
    const art = draw(screenModules(settings([on('accepted', { show: 'art' })]), withPass));
    expect(art.textContent).toContain('Monthly');
  });
  it('draws the plain mark in Accepted here only when the door shows it', () => {
    const off = draw(screenModules(settings([on('accepted', { show: 'tiles' })]), info));
    expect(off.querySelector('.sm-title-mark')).toBeNull();
    const shown = { ...info, liveCodeMark: true } as typeof info;
    const mark = draw(screenModules(settings([on('accepted', { show: 'tiles' })]), shown));
    expect(mark.querySelector('.sm-title-mark')).not.toBeNull();
  });
});

describe('sealOf and cueNfc', () => {
  it('seals only a verified view on a door that shows the mark', () => {
    expect(sealOf({ liveCode: true }, { liveCodeMark: true })).toBe(true);
    expect(sealOf({ liveCode: true }, { liveCodeMark: false })).toBe(false);
    expect(sealOf({}, { liveCodeMark: true })).toBe(false);
    expect(sealOf(null, { liveCodeMark: true })).toBe(false);
    expect(sealOf({ liveCode: true }, undefined)).toBe(false);
  });
  it('says Tap from the door ways, else from the device', () => {
    expect(cueNfc({ ways: ['camera'] }, true)).toBe(false);
    expect(cueNfc({ ways: ['nfc'] }, false)).toBe(true);
    expect(cueNfc({ ways: [] }, true)).toBe(true);
    expect(cueNfc(undefined, false)).toBe(false);
  });
});

describe('howtoOn', () => {
  it('is true only when the how-to module is on and there are ways to show', () => {
    expect(howtoOn(settings([on('howto')]), info)).toBe(true);
    expect(howtoOn(settings([{ ...on('howto'), on: false }]), info)).toBe(false);
    expect(howtoOn(settings([on('help')]), info)).toBe(false);
    expect(howtoOn(settings([on('howto')]), { ...info, ways: [] })).toBe(false);
    expect(howtoOn(undefined, info)).toBe(false);
  });
});
