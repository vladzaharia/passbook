import { describe, expect, it } from 'vitest';
import { TYPE2_CHIPS } from '../../../../shared/contracts/reader-allow-write.ts';
import { isType2FrameAllowed } from '../../../../shared/contracts/reader-bridge.ts';
import { planType2Lock } from './lock-plan.ts';
import type { KnownType2Chip } from './ndef.ts';
import { type2Sim } from './type2-sim.ts';
import { runFrames } from './write-type2.ts';

const CHIPS = Object.keys(TYPE2_CHIPS) as KnownType2Chip[];
const cfgChips = CHIPS.filter((c) => 'cfg' in TYPE2_CHIPS[c]);
const cfgOf = (chip: KnownType2Chip) =>
  (TYPE2_CHIPS[chip] as { cfg: { cfg0: number; cfg1: number; pwd: number; pack: number } }).cfg;
const OLD = { pwd: 'DEADBEEF', pack: '1234' };
const NEW = { pwd: 'A1B2C3D4', pack: 'E5F6' };
const PROTECTED = { cfg0: [0, 0, 0, 4], cfg1: [0, 0, 0, 0] };

const plan = (chip: KnownType2Chip) => {
  const r = planType2Lock({
    chip,
    lock: 'password',
    password: NEW,
    cfg: PROTECTED,
    authenticated: true,
  });
  if (!r.ok) throw new Error(r.reason);
  return r.plan;
};
const seedOf = (chip: KnownType2Chip) => {
  const c = cfgOf(chip);
  return {
    [c.cfg0]: '00000004',
    [c.cfg1]: '00000000',
    [c.pwd]: OLD.pwd,
    [c.pack]: `${OLD.pack}0000`,
  };
};

describe('re-keying a protected tag', () => {
  it('opens AUTH0 and reads it back, then writes PWD, PACK, checks `1B`, then CFG1, CFG0', () => {
    for (const chip of cfgChips) {
      const c = cfgOf(chip);
      const p = plan(chip);
      expect(p.pages).toEqual([c.cfg0, -1, c.pwd, c.pack, -1, c.cfg1, c.cfg0]);
      expect(p.frames[0]).toBe(`A2${c.cfg0.toString(16).toUpperCase().padStart(2, '0')}000000FF`);
      expect(p.frames[1]).toBe(`30${c.cfg0.toString(16).toUpperCase().padStart(2, '0')}`);
      expect(p.frames[4]).toBe(`1B${NEW.pwd}`);
      expect(p.answers).toEqual({ 1: '000000FF', 4: NEW.pack });
      for (const f of p.frames) expect(isType2FrameAllowed(f, { chip }, 'password')).toBe(true);
    }
  });

  it('completes on a protected simulated tag once authenticated, and not without it', async () => {
    for (const chip of cfgChips) {
      const p = plan(chip);
      const sim = type2Sim(chip, seedOf(chip));
      expect(await sim.send(`1B${OLD.pwd}`)).toBe(OLD.pack);
      expect(await runFrames(p.frames, sim.send, p.answers)).toEqual({ ok: true });
      const cold = type2Sim(chip, seedOf(chip));
      expect(await runFrames(p.frames, cold.send, p.answers)).toEqual({ ok: false, failedAt: 0 });
    }
  });

  it('a failure at any step leaves the tag open or protected under a verified password', async () => {
    for (const chip of cfgChips) {
      const c = cfgOf(chip);
      const p = plan(chip);
      const proved = p.frames.findIndex((f) => f.startsWith('1B'));
      for (let k = 0; k < p.frames.length; k++) {
        const sim = type2Sim(chip, seedOf(chip));
        await sim.send(`1B${OLD.pwd}`);
        const sent: string[] = [];
        const out = await runFrames(
          p.frames,
          async (f) => {
            sent.push(f);
            return sent.length - 1 === k ? null : sim.send(f);
          },
          p.answers,
        );
        expect(out).toEqual({ ok: false, failedAt: k });
        expect(sent).toHaveLength(k + 1);
        const auth0 = sim.mem.get(c.cfg0)?.[3] ?? 0xff;
        const pwd = (sim.mem.get(c.pwd) ?? []).map((b) => b.toString(16).padStart(2, '0'));
        const open = auth0 > c.pwd;
        const verified = k > proved && pwd.join('').toUpperCase() === NEW.pwd;
        // Step 0 failing changes nothing: the tag keeps the old, known password.
        expect(k === 0 || open || verified, `${chip} step ${k}`).toBe(true);
      }
    }
  });
});
