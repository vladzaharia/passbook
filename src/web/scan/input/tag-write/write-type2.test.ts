import { describe, expect, it } from 'vitest';
import vectors from '../../../../../test/vectors/tag-write.json';
import { TYPE2_CHIPS, type Type2Chip } from '../../../../shared/contracts/reader-allow-write.ts';
import { isType2FrameAllowed } from '../../../../shared/contracts/reader-bridge.ts';
import { planType2Lock } from './lock-plan.ts';
import { type KnownType2Chip, tagLinkUri, type2UserBytes, uriRecord } from './ndef.ts';
import { compareReadBack, planType2Write } from './write-type2.ts';

const CHIPS = Object.keys(TYPE2_CHIPS) as KnownType2Chip[];
const bytes = (h: string) => (h.match(/../g) ?? []).map((x) => Number.parseInt(x, 16));
const link = [uriRecord(tagLinkUri('https://passbook.mobile', 'AbCdEfGhIjKlMnOpQrStUv'))];
const ccFor = (chip: KnownType2Chip) => [0xe1, 0x10, Math.floor(type2UserBytes(chip) / 8), 0];
const CFG = { cfg0: [4, 0, 0, 0xff], cfg1: [0xc3, 5, 0, 0] };
const PASSWORD = { pwd: 'A1B2C3D4', pack: 'E5F6' };

interface Vector {
  name: string;
  chip: KnownType2Chip;
  tag: string;
  cc?: string;
  uri?: string;
  lock?: 'none' | 'password' | 'permanent';
  input?: Partial<Parameters<typeof planType2Lock>[0]>;
  refused?: string;
  need?: number;
  have?: number;
  frames?: string[];
  responses?: string[];
  lockFlag?: boolean;
  readBack?: {
    reads: string[];
    expect: Record<string, string>;
    responses: string[];
    mismatch?: number | null;
  };
}
const cases = vectors.cases as Vector[];

describe('tag-write vectors', () => {
  it('cover every chip with eight cases', () => {
    for (const chip of CHIPS) expect(cases.filter((c) => c.chip === chip)).toHaveLength(8);
  });

  for (const c of cases) {
    it(c.name, () => {
      if (c.tag === 'link' || c.tag === 'exact' || c.tag === 'over' || c.tag === 'mismatch') {
        const cc = bytes(c.cc ?? '');
        const r = planType2Write({ chip: c.chip, cc, records: [uriRecord(c.uri ?? '')] });
        if (c.refused) {
          expect(r).toMatchObject({ ok: false, reason: c.refused, need: c.need, have: c.have });
          return;
        }
        if (!r.ok) throw new Error(r.reason);
        expect(r.plan.frames).toEqual(c.frames);
        expect(r.plan.readBack.reads.map((x) => x.frame)).toEqual(c.readBack?.reads);
        expect(r.plan.readBack.expect).toEqual(
          Object.fromEntries(
            Object.entries(c.readBack?.expect ?? {}).map(([k, v]) => [Number(k), v]),
          ),
        );
        expect(compareReadBack(r.plan.readBack, c.readBack?.responses ?? [])).toBe(
          c.readBack?.mismatch ?? null,
        );
      } else {
        const r = planType2Lock({ chip: c.chip, lock: c.lock ?? 'none', ...c.input });
        if (c.refused) {
          expect(r).toEqual({ ok: false, reason: c.refused });
          return;
        }
        if (!r.ok) throw new Error(r.reason);
        expect(r.plan.frames).toEqual(c.frames);
        expect(r.plan.lockFlag).toBe(c.lockFlag);
        expect(r.plan.readBack?.reads.map((x) => x.frame)).toEqual(c.readBack?.reads);
      }
    });
  }

  it('every frame of every vector passes the allow-list for its chip', () => {
    for (const c of cases) {
      for (const f of [...(c.frames ?? []), ...(c.readBack?.reads ?? [])])
        expect(
          isType2FrameAllowed(f, { chip: c.chip }, c.lockFlag ?? false),
          `${c.name} ${f}`,
        ).toBe(true);
    }
  });
});

describe('write plan', () => {
  it('writes the first page last and never touches pages 0 to 3', () => {
    for (const chip of CHIPS) {
      const r = planType2Write({ chip, cc: ccFor(chip), records: link });
      if (!r.ok) throw new Error(r.reason);
      expect(r.plan.pages.at(-1)).toBe(4);
      expect(Math.min(...r.plan.pages)).toBe(4);
      for (const f of r.plan.frames) {
        expect(bytes(f)[1]).toBeGreaterThanOrEqual(4);
        expect(isType2FrameAllowed(f, { chip })).toBe(true);
      }
    }
  });

  it('refuses an unknown chip, a blank CC and a message over the CC size', () => {
    const base = { cc: ccFor('ntag213'), records: link };
    expect(planType2Write({ ...base, chip: 'unknown' })).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHIP',
    });
    expect(planType2Write({ ...base, chip: 'ntag999' as Type2Chip })).toEqual({
      ok: false,
      reason: 'UNKNOWN_CHIP',
    });
    expect(planType2Write({ ...base, chip: 'ntag213', cc: [0, 0, 0, 0] })).toMatchObject({
      reason: 'NOT_FORMATTED',
    });
    expect(planType2Write({ ...base, chip: 'ntag213', cc: [0xe1, 0x10, 5, 0] })).toMatchObject({
      reason: 'TOO_LARGE',
      need: 48,
      have: 40,
    });
  });

  it('reports a short or wrong read-back at the first page it covers', () => {
    const r = planType2Write({ chip: 'ntag213', cc: ccFor('ntag213'), records: link });
    if (!r.ok) throw new Error(r.reason);
    expect(compareReadBack(r.plan.readBack, [])).toBe(4);
  });
});

describe('lock plan', () => {
  const cfgChips = CHIPS.filter((c) => 'cfg' in TYPE2_CHIPS[c]);

  it('writes PWD and PACK before AUTH0 on every chip with a password', () => {
    for (const chip of cfgChips) {
      const cfg = (TYPE2_CHIPS[chip] as { cfg: { cfg0: number; pwd: number; pack: number } }).cfg;
      const r = planType2Lock({ chip, lock: 'password', password: PASSWORD, cfg: CFG });
      if (!r.ok) throw new Error(r.reason);
      const at = (p: number) => r.plan.pages.indexOf(p);
      expect(at(cfg.pwd)).toBeLessThan(at(cfg.cfg0));
      expect(at(cfg.pack)).toBeLessThan(at(cfg.cfg0));
      expect(r.plan.pages.at(-1)).toBe(cfg.cfg0);
      const f = r.plan.frames[at(cfg.cfg0)] ?? '';
      expect(bytes(f).slice(2)).toEqual([4, 0, 0, 4]);
      expect(r.plan.lockFlag).toBe(false);
    }
  });

  it('clears PROT, CFGLCK and AUTHLIM and keeps the other ACCESS bits', () => {
    const r = planType2Lock({
      chip: 'ntag215',
      lock: 'password',
      password: PASSWORD,
      cfg: { cfg0: CFG.cfg0, cfg1: [0xff, 5, 0, 0] },
    });
    if (!r.ok) throw new Error(r.reason);
    expect(bytes(r.plan.frames[2] ?? '').slice(2)).toEqual([0x38, 5, 0, 0]);
  });

  it('refuses a password on Ultralight C, with a typed reason', () => {
    expect(planType2Lock({ chip: 'mf0ulc', lock: 'password', password: PASSWORD })).toEqual({
      ok: false,
      reason: 'NO_PASSWORD',
    });
  });

  it('needs the password and the config pages as read', () => {
    expect(planType2Lock({ chip: 'ntag213', lock: 'password', cfg: CFG })).toMatchObject({
      reason: 'PASSWORD_REQUIRED',
    });
    expect(planType2Lock({ chip: 'ntag213', lock: 'password', password: PASSWORD })).toMatchObject({
      reason: 'CONFIG_REQUIRED',
    });
  });

  it('emits the permanent lock only with an explicit grant', () => {
    for (const chip of CHIPS) {
      expect(planType2Lock({ chip, lock: 'permanent', cfg: CFG })).toEqual({
        ok: false,
        reason: 'PERMANENT_NOT_ALLOWED',
      });
      const r = planType2Lock({ chip, lock: 'permanent', permanentAllowed: true, cfg: CFG });
      if (!r.ok) throw new Error(r.reason);
      expect(r.plan.lockFlag).toBe(true);
      expect(r.plan.pages).toContain(2);
      for (const f of r.plan.frames) expect(isType2FrameAllowed(f, { chip }, true)).toBe(true);
    }
  });

  it('is not allowed by the allow-list without the lock flag', () => {
    const r = planType2Lock({
      chip: 'ntag213',
      lock: 'permanent',
      permanentAllowed: true,
      cfg: CFG,
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.plan.frames.some((f) => !isType2FrameAllowed(f, { chip: 'ntag213' }, false))).toBe(
      true,
    );
  });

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

  it('never writes page 0 or 1, and page 2 only in a permanent lock', () => {
    for (const chip of CHIPS) {
      for (const lock of ['password', 'permanent'] as const) {
        const r = planType2Lock({
          chip,
          lock,
          permanentAllowed: true,
          password: PASSWORD,
          cfg: CFG,
        });
        if (!r.ok) continue;
        for (const p of r.plan.pages) {
          expect(p).toBeGreaterThanOrEqual(2);
          if (lock === 'password') expect(p).toBeGreaterThan(3);
        }
      }
    }
  });
});
