import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, 'beats-5.css'), 'utf8');
const [motion, reduced] = css.split('@media (prefers-reduced-motion: reduce)');

describe('the access beats', () => {
  it.each(['gate', 'bye', 'relent'])('%s is defined for motion', (beat) => {
    expect(motion).toContain(`[data-beat="${beat}"]`);
  });
  it('every animation sits behind no-preference', () => {
    const outside = (motion ?? '').replace(
      /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*$/,
      '',
    );
    expect(outside.replace(/@keyframes[\s\S]*?\n\}\n/g, '')).not.toMatch(/animation:/);
  });
  it('reduced motion holds the end pose, with no animation', () => {
    expect(reduced).toContain('[data-beat="gate"]');
    expect(reduced).toContain('[data-beat="bye"]');
    expect(reduced).not.toMatch(/animation/);
  });
  it('the beats load with the scanner', () => {
    expect(readFileSync(join(__dirname, 'beats.css'), 'utf8')).toContain('beats-5.css');
  });
});

describe('the link beat', () => {
  const beats6 = readFileSync(join(__dirname, 'beats-6.css'), 'utf8');
  const prop = readFileSync(join(__dirname, '../assign/tag-prop.css'), 'utf8');
  it('dips the pass and moves the tag only for motion', () => {
    expect(beats6).toContain('[data-beat="link"][data-run] [data-part="c2"]');
    expect(prop).toContain('scan-link-fly');
    const outside = prop
      .replace(/@keyframes[\s\S]*?\n\}\n/g, '')
      .replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}\n/, '');
    expect(outside).not.toMatch(/animation:/);
  });
});

describe('the beat numbers', () => {
  const read = (f: string) => readFileSync(join(__dirname, f), 'utf8');
  const all = ['beats-1.css', 'beats-2.css', 'beats-3.css', 'beats-4.css'].map(read).join('\n');
  const ms = (name: string) =>
    [...all.matchAll(new RegExp(`animation: ${name} (\\d+)ms`, 'g'))].map((m) => Number(m[1]));
  it('hop is 8 px over 600 ms', () => {
    expect(ms('wl-b-hop')).toEqual([600]);
    expect(all).toMatch(/@keyframes wl-b-hop \{[\s\S]*?translate: 0 -8px/);
  });
  it('tilt is 6 deg over 400 ms', () => {
    expect(ms('wl-b-tilt')).toEqual([400]);
    expect(all).toMatch(/@keyframes wl-b-tilt \{[\s\S]*?rotate: 6deg/);
  });
  it('shake is three 6 px swings over 420 ms', () => {
    expect(ms('wl-b-shake')).toEqual([420]);
    const keys = /@keyframes wl-b-shake \{([\s\S]*?)\n\}\n/.exec(all)?.[1] ?? '';
    const stops = [...keys.matchAll(/([\d%,.\s]+)\{\s*translate: -?6px 0/g)].flatMap((m) =>
      (m[1] ?? '').match(/\d+%/g),
    );
    expect(stops).toHaveLength(3);
  });
  it('the public dip is 4 px, the cable drop 480 ms', () => {
    expect(all).toMatch(/@keyframes wl-b-dip3 \{[\s\S]*?translate: 0 4px/);
    expect(ms('wl-b-flinch')).toEqual([480]);
  });
  it('reduced motion turns every scan beat into one 120 ms fade', () => {
    const [, reduced] = read('beats.css').split('@media (prefers-reduced-motion: reduce)');
    expect(reduced).toContain('[data-beat][data-run]');
    expect(reduced).toMatch(/animation: wl-b-fade 120ms/);
    expect(read('beats.css')).toMatch(/@keyframes wl-b-fade \{\s*from \{\s*opacity/);
  });
});
