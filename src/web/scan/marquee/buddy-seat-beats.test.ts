import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { POSE_OF } from './buddy-seat.tsx';

const CAP_MS = 480;
const KIT = 'src/web/scan/buddy';
const read = (p: string) => readFileSync(p, 'utf8');
const seatCss = read('src/web/scan/marquee/buddy-seat.css');

interface Run {
  beat: string;
  target: string;
  ms: number;
}

/** Every `.wl-buddy[data-beat=...] <target> { animation: ... Nms }` the kit declares, per beat. */
function kitRuns(): Run[] {
  const css = readdirSync(KIT)
    .filter((f) => f.endsWith('.css'))
    .map((f) => read(`${KIT}/${f}`))
    .join('\n');
  const runs: Run[] = [];
  for (const m of css.matchAll(/([^{}]*\[data-beat[^{}]*)\{([^{}]*)\}/g)) {
    const selector = m[1] ?? '';
    const anim = /animation:\s*[\w-]+\s+(\d+)ms/.exec(m[2] ?? '');
    if (!anim) continue;
    const beats = [...selector.matchAll(/data-beat="(\w+)"/g)].map((b) => b[1] ?? '');
    const target = selector.split('[data-run]')[1]?.trim() ?? '';
    for (const beat of beats) runs.push({ beat, target, ms: Number(anim[1]) });
  }
  return runs;
}

/** The targets the seat's own rules retime to 480 ms, per beat. */
function seatCapped(): Map<string, string> {
  const capped = new Map<string, string>();
  for (const m of seatCss.matchAll(/([^{}]*)\{\s*animation-duration:\s*(\d+)ms;\s*\}/g)) {
    if (Number(m[2]) > CAP_MS) continue;
    for (const part of (m[1] ?? '').split(/,\s*(?=\.bd-seat)/)) {
      const beat = /data-beat="(\w+)"/.exec(part)?.[1];
      const after = part.split('[data-run]')[1] ?? '';
      if (beat) capped.set(beat, `${capped.get(beat) ?? ''} ${after}`);
    }
  }
  return capped;
}

describe('seat beats', () => {
  const beats = new Set(Object.values(POSE_OF).flatMap((p) => (p.beat ? [p.beat] : [])));
  const runs = kitRuns().filter((r) => beats.has(r.beat));
  const capped = seatCapped();

  it('reads the kit durations for every beat the seat uses', () => {
    expect(runs.length).toBeGreaterThan(10);
    for (const b of beats) expect(runs.some((r) => r.beat === b)).toBe(true);
  });

  it('no beat in the seat runs longer than 480 ms, kit duration or seat override', () => {
    const over = runs.filter((r) => {
      if (r.ms <= CAP_MS) return false;
      const tokens = r.target.match(/data-(?:body|trunk|look)|data-part="\w+"/g) ?? [];
      const listed = capped.get(r.beat) ?? '';
      // Every element the rule animates must be named in a seat rule that sets 480 ms or less.
      return !tokens.every((t) => listed.includes(t));
    });
    expect(over).toEqual([]);
  });

  it('the override sits under prefers-reduced-motion: no-preference and is scoped to the seat', () => {
    expect(seatCss).toMatch(/prefers-reduced-motion: no-preference\) \{\s*\.bd-seat/);
    expect(seatCss).toMatch(/animation-duration:\s*480ms/);
  });
});
