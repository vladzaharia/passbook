import { describe, expect, it } from 'vitest';
import { TYPE2_CHIPS } from '../../../../shared/contracts/reader-allow-write.ts';
import { isType2FrameAllowed } from '../../../../shared/contracts/reader-bridge.ts';
import { planType2Lock } from './lock-plan.ts';
import type { KnownType2Chip } from './ndef.ts';
import { type2Sim } from './type2-sim.ts';
import { compareReadBack, hex, runFrames } from './write-type2.ts';

const CHIPS = Object.keys(TYPE2_CHIPS) as KnownType2Chip[];
const cfgChips = CHIPS.filter((c) => 'cfg' in TYPE2_CHIPS[c]);
const CFG = { cfg0: [0, 0, 0, 0xff], cfg1: [0, 0, 0, 0] };
const PASSWORD = { pwd: 'A1B2C3D4', pack: 'E5F6' };
const CC = [0xe1, 0x10, 0x12, 0];
const bytes = (h: string) => (h.match(/../g) ?? []).map((x) => Number.parseInt(x, 16));
const rowOf = (chip: KnownType2Chip) =>
  TYPE2_CHIPS[chip] as { lock?: number; dynLock?: number[]; cfg?: { cfg0: number; cfg1: number } };

const permanent = (chip: KnownType2Chip) =>
  planType2Lock({
    chip,
    lock: 'permanent',
    permanentAllowed: true,
    cc: CC,
    ...(rowOf(chip).cfg ? { cfg: CFG } : { auth0: [0x30, 0, 0, 0] }),
  });

describe('password plan', () => {
  it('writes PWD and PACK, then authenticates, then ACCESS, then AUTH0 last', () => {
    for (const chip of cfgChips) {
      const cfg = (TYPE2_CHIPS[chip] as { cfg: { cfg0: number; pwd: number; pack: number } }).cfg;
      const r = planType2Lock({ chip, lock: 'password', password: PASSWORD, cfg: CFG });
      if (!r.ok) throw new Error(r.reason);
      expect(r.plan.pages).toEqual([cfg.pwd, cfg.pack, -1, cfg.cfg0 + 1, cfg.cfg0]);
      expect(r.plan.frames[2]).toBe('1BA1B2C3D4');
      expect(r.plan.answers).toEqual({ 2: 'E5F6' });
      expect(bytes(r.plan.frames.at(-1) ?? '').slice(2)).toEqual([0, 0, 0, 4]);
      expect(r.plan.lockFlag).toBe(true);
      for (const f of r.plan.frames)
        expect(isType2FrameAllowed(f, { chip }, 'permanent')).toBe(true);
      // Without a verified hold the config, key and PWD_AUTH frames are refused.
      expect(r.plan.frames.some((f) => !isType2FrameAllowed(f, { chip }, 'none'))).toBe(true);
    }
  });

  it('clears PROT, CFGLCK and AUTHLIM, keeps the other ACCESS bits and VCTID', () => {
    const r = planType2Lock({
      chip: 'ntag215',
      lock: 'password',
      password: PASSWORD,
      cfg: { cfg0: CFG.cfg0, cfg1: [0xbf, 5, 0, 0] },
    });
    if (!r.ok) throw new Error(r.reason);
    expect(bytes(r.plan.frames[3] ?? '').slice(2)).toEqual([0x38, 5, 0, 0]);
  });

  it('refuses a locked config, and a tag already protected unless authenticated', () => {
    const locked = { cfg0: CFG.cfg0, cfg1: [0x40, 0, 0, 0] };
    expect(
      planType2Lock({ chip: 'ntag213', lock: 'password', password: PASSWORD, cfg: locked }),
    ).toEqual({ ok: false, reason: 'CONFIG_LOCKED' });
    const prot = { cfg0: [0, 0, 0, 4], cfg1: CFG.cfg1 };
    const base = { chip: 'ntag213' as const, lock: 'password' as const, password: PASSWORD };
    expect(planType2Lock({ ...base, cfg: prot })).toEqual({
      ok: false,
      reason: 'ALREADY_PROTECTED',
    });
    expect(planType2Lock({ ...base, cfg: prot, authenticated: true })).toMatchObject({ ok: true });
    expect(planType2Lock({ ...base, cfg: { ...prot, cfg0: [0, 0, 0, 0x2d] } })).toMatchObject({
      ok: true,
    });
    for (const auth0 of [0x2b, 0x2c])
      expect(planType2Lock({ ...base, cfg: { ...prot, cfg0: [0, 0, 0, auth0] } })).toMatchObject({
        reason: 'ALREADY_PROTECTED',
      });
  });

  it('refuses a password on Ultralight C, and needs the password and config as read', () => {
    expect(planType2Lock({ chip: 'mf0ulc', lock: 'password', password: PASSWORD })).toEqual({
      ok: false,
      reason: 'NO_PASSWORD',
    });
    expect(planType2Lock({ chip: 'ntag213', lock: 'password', cfg: CFG })).toMatchObject({
      reason: 'PASSWORD_REQUIRED',
    });
    expect(planType2Lock({ chip: 'ntag213', lock: 'password', password: PASSWORD })).toMatchObject({
      reason: 'CONFIG_REQUIRED',
    });
  });

  it('completes on the simulated tag, and stops when PWD_AUTH does not answer PACK', async () => {
    for (const chip of cfgChips) {
      const row = rowOf(chip).cfg;
      const r = planType2Lock({ chip, lock: 'password', password: PASSWORD, cfg: CFG });
      if (!r.ok || !row) throw new Error('plan');
      const good = type2Sim(chip, { [row.cfg0]: hex(CFG.cfg0), [row.cfg1]: hex(CFG.cfg1) });
      expect(await runFrames(r.plan.frames, good.send, r.plan.answers)).toEqual({ ok: true });
      const sent: string[] = [];
      const wrong = await runFrames(
        r.plan.frames,
        async (f) => {
          sent.push(f);
          return f.startsWith('1B') ? '0000' : '0A';
        },
        r.plan.answers,
      );
      expect(wrong).toEqual({ ok: false, failedAt: 2 });
      expect(sent).toHaveLength(3);
    }
  });
});

describe('permanent plan', () => {
  it('is refused without the grant, with an unformatted CC, and for a chip with no mask', () => {
    for (const chip of CHIPS) {
      expect(planType2Lock({ chip, lock: 'permanent', cc: CC, cfg: CFG })).toEqual({
        ok: false,
        reason: 'PERMANENT_NOT_ALLOWED',
      });
      for (const cc of [undefined, [0, 0, 0, 0], [0xe1, 0x20, 0x12, 0]])
        expect(
          planType2Lock({ chip, lock: 'permanent', permanentAllowed: true, cfg: CFG, cc }),
        ).toEqual({ ok: false, reason: 'NOT_FORMATTED' });
    }
  });

  it('writes the CC lock first, then the dynamic lock page, then page 2, then CFGLCK', () => {
    for (const chip of CHIPS) {
      const row = rowOf(chip);
      const r = permanent(chip);
      if (!r.ok) throw new Error(r.reason);
      const want: [number, string][] = [[3, '0000000F']];
      if (row.lock !== undefined) want.push([row.lock, hex([...(row.dynLock ?? []), 0])]);
      want.push([2, '0000FFFF']);
      if (row.cfg) want.push([row.cfg.cfg1, '40000000']);
      expect(r.plan.pages).toEqual(want.map(([p]) => p));
      expect(r.plan.frames).toEqual(want.map(([p, d]) => `A2${hex([p])}${d}`));
      expect(r.plan.lockFlag).toBe(true);
      for (const f of r.plan.frames)
        expect(isType2FrameAllowed(f, { chip }, 'permanent')).toBe(true);
    }
  });

  it('uses the datasheet dynamic lock mask and never sets RFUI bits', () => {
    const masks: Record<string, string> = {
      ntag213: 'FF0F3F00',
      ntag215: 'FF000F00',
      ntag216: 'FF3F7F00',
      mf0ul21: 'FF031F00',
      mf0ulc: 'FFFF0000',
    };
    for (const [chip, frame] of Object.entries(masks)) {
      const r = permanent(chip as KnownType2Chip);
      if (!r.ok) throw new Error(r.reason);
      expect(r.plan.frames).toContain(
        `A2${hex([rowOf(chip as KnownType2Chip).lock ?? 0])}${frame}`,
      );
    }
    const ul11 = permanent('mf0ul11');
    if (!ul11.ok) throw new Error(ul11.reason);
    expect(ul11.plan.pages).toEqual([3, 2, rowOf('mf0ul11').cfg?.cfg1]);
  });

  it('reads back pages 2, 3, the dynamic lock page and CFG1, including Ultralight C', () => {
    for (const chip of CHIPS) {
      const row = rowOf(chip);
      const r = permanent(chip);
      if (!r.ok || !r.plan.readBack) throw new Error('plan');
      const rb = r.plan.readBack;
      expect(rb.expect[2]).toBe('0000FFFF');
      expect(rb.mask?.[2]).toBe('0000FFFF');
      expect(rb.expect[3]).toBe('E110120F');
      if (row.lock !== undefined) expect(Object.keys(rb.expect).map(Number)).toContain(row.lock);
      if (row.cfg) expect(rb.expect[row.cfg.cfg1]).toBe('40000000');
    }
    expect(permanent('ntag213')).toMatchObject({
      plan: { readBack: { expect: { 40: 'FF0F3FBD' } } },
    });
  });

  it('completes on the simulated tag and the read-back matches', async () => {
    for (const chip of CHIPS) {
      const row = rowOf(chip);
      const r = permanent(chip);
      if (!r.ok || !r.plan.readBack) throw new Error('plan');
      const seed: Record<number, string> = { 3: hex(CC) };
      if (row.cfg) {
        seed[row.cfg.cfg0] = hex(CFG.cfg0);
        seed[row.cfg.cfg1] = hex(CFG.cfg1);
      }
      const sim = type2Sim(chip, seed);
      expect(await runFrames(r.plan.frames, sim.send)).toEqual({ ok: true });
      const reads = await Promise.all(r.plan.readBack.reads.map((x) => sim.send(x.frame)));
      expect(compareReadBack(r.plan.readBack, reads as string[])).toBeNull();
    }
  });

  it('would fail with page 2 before page 3: the simulated tag NAKs the CC write', async () => {
    const sim = type2Sim('mf0ul21', { 3: 'E1101000' });
    expect(await sim.send('A2020000FFFF')).toBe('0A');
    expect(await sim.send('A203E110100F')).toBeNull();
  });

  it('refuses before any frame when AUTH0 covers the pages it writes, unless authenticated', () => {
    const ntag = { chip: 'ntag213' as const, lock: 'permanent' as const, cc: CC };
    const base = { ...ntag, permanentAllowed: true };
    const prot = { cfg0: [0, 0, 0, 4], cfg1: CFG.cfg1 };
    expect(planType2Lock({ ...base, cfg: prot })).toEqual({
      ok: false,
      reason: 'ALREADY_PROTECTED',
    });
    expect(planType2Lock({ ...base, cfg: prot, authenticated: true })).toMatchObject({ ok: true });
    expect(planType2Lock({ ...base, cfg: { ...prot, cfg0: [0, 0, 0, 0x2b] } })).toMatchObject({
      ok: true,
    });
    expect(planType2Lock({ ...base, cfg: { ...prot, cfg0: [0, 0, 0, 0x2a] } })).toEqual({
      ok: false,
      reason: 'ALREADY_PROTECTED',
    });
    expect(planType2Lock({ ...base, cfg: { cfg0: CFG.cfg0, cfg1: [0x40, 0, 0, 0] } })).toEqual({
      ok: false,
      reason: 'CONFIG_LOCKED',
    });
    expect(planType2Lock({ ...base, cfg: { cfg0: [], cfg1: [] } })).toEqual({
      ok: false,
      reason: 'CONFIG_REQUIRED',
    });
  });

  it('stops at a failed frame: nothing after it is attempted', async () => {
    for (const chip of CHIPS) {
      const r = permanent(chip);
      if (!r.ok) throw new Error(r.reason);
      for (let k = 0; k < r.plan.frames.length; k++) {
        const sent: string[] = [];
        const out = await runFrames(r.plan.frames, async (f) => {
          sent.push(f);
          return sent.length - 1 === k ? null : '0A';
        });
        expect(out).toEqual({ ok: false, failedAt: k });
        expect(sent).toEqual(r.plan.frames.slice(0, k + 1));
      }
    }
  });

  it('is not allowed by the allow-list without the lock flag', () => {
    const r = permanent('ntag213');
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.frames.some((f) => !isType2FrameAllowed(f, { chip: 'ntag213' }, 'none'))).toBe(
      true,
    );
  });

  it('on Ultralight C needs AUTH0 (page 2Ah) and refuses when it covers the lock page', () => {
    const base = {
      chip: 'mf0ulc' as const,
      lock: 'permanent' as const,
      permanentAllowed: true,
      cc: CC,
    };
    expect(planType2Lock(base)).toEqual({ ok: false, reason: 'CONFIG_REQUIRED' });
    expect(planType2Lock({ ...base, auth0: [0x30, 0, 0, 0] })).toMatchObject({ ok: true });
    expect(planType2Lock({ ...base, auth0: [0x29, 0, 0, 0] })).toMatchObject({ ok: true });
    for (const a of [0x28, 0x03, 0x00])
      expect(planType2Lock({ ...base, auth0: [a, 0, 0, 0] })).toEqual({
        ok: false,
        reason: 'ALREADY_PROTECTED',
      });
    expect(planType2Lock({ ...base, auth0: [0x28, 0, 0, 0], authenticated: true })).toMatchObject({
      ok: true,
    });
  });

  it('needs CFG1 on a chip with a config page', () => {
    expect(
      planType2Lock({ chip: 'ntag213', lock: 'permanent', permanentAllowed: true, cc: CC }),
    ).toEqual({ ok: false, reason: 'CONFIG_REQUIRED' });
  });
});

describe('none', () => {
  it('writes nothing for none and refuses an unknown chip', () => {
    expect(planType2Lock({ chip: 'ntag213', lock: 'none' })).toMatchObject({
      ok: true,
      plan: { frames: [] },
    });
    expect(planType2Lock({ chip: 'unknown', lock: 'none' })).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHIP',
    });
  });

  it('never writes page 0 or 1', () => {
    for (const chip of CHIPS) {
      for (const lock of ['password', 'permanent'] as const) {
        const r = planType2Lock({
          chip,
          lock,
          permanentAllowed: true,
          password: PASSWORD,
          cfg: CFG,
          cc: CC,
        });
        if (r.ok) for (const p of r.plan.pages) expect(p === -1 || p >= 2).toBe(true);
      }
    }
  });
});
