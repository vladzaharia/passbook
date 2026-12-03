import { beforeAll, describe, expect, it, vi } from 'vitest';
import { putSaved, rememberPlan } from './import-mappings.ts';
import {
  type ImportHarness,
  setupImportHarness,
  plan as testPlan,
} from './import-test-fixtures.ts';
import * as repo from './repo-import-mappings.ts';
import { savedPlan, savePlan } from './repo-import-mappings.ts';

let h: ImportHarness;
beforeAll(async () => {
  h = await setupImportHarness();
});

const templateId = () => h.kit.template.id;
const json = (n: number) => JSON.stringify({ v: 2, saved: [], n });
const plan = () => testPlan() as never;

describe('saved import mappings', () => {
  it('saves only against the plan it read', async () => {
    const { ctx } = h.kit;
    const a = h.keyAuthority;
    expect(await savePlan(ctx, a, templateId(), json(1), 'k', null)).toBe(true);
    expect(await savePlan(ctx, a, templateId(), json(2), 'k', null)).toBe(false);
    expect(await savePlan(ctx, a, templateId(), json(2), 'k', json(9))).toBe(false);
    expect(await savePlan(ctx, a, templateId(), json(2), 'k', json(1))).toBe(true);
    expect(await savedPlan(ctx.env.DB, a.orgId, templateId())).toBe(json(2));
  });

  it('refuses a saved mapping written over a stale read with 409', async () => {
    const { ctx } = h.kit;
    const spy = vi.spyOn(repo, 'savePlan').mockResolvedValue(false);
    try {
      await expect(
        putSaved(ctx, h.keyAuthority, templateId(), {
          name: 'stale',
          columns: [],
          plan: plan(),
        }),
      ).rejects.toMatchObject({ status: 409, code: 'IMPORT_MAPPINGS_CHANGED' });
    } finally {
      spy.mockRestore();
    }
  });

  it('keeps going when the last plan loses the write twice, and says so in the log', async () => {
    const { ctx } = h.kit;
    const warn = vi.spyOn(ctx.log, 'warn');
    const spy = vi.spyOn(repo, 'savePlan').mockResolvedValue(false);
    try {
      await expect(
        rememberPlan(ctx, h.keyAuthority, templateId(), plan()),
      ).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith(
        'pass_import.plan_not_remembered',
        expect.objectContaining({ code: 'IMPORT_MAPPINGS_CHANGED' }),
      );
    } finally {
      spy.mockRestore();
      warn.mockRestore();
    }
  });
});
