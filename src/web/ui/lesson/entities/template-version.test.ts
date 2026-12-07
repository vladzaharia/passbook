import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { adapter, summarizeVersion } from './template-version.ts';

const h = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../../lib/api.ts', () => ({ api: { get: h.get } }));

const manifest = (over: Record<string, unknown> = {}) => ({
  inputs: {
    required: ['tier'],
    properties: { tier: { type: 'string', 'x-label': 'Member tier' } },
  },
  sample: { tier: 'Gold' },
  bindings: [{ to: { field: 'tierField' }, value: '{{tier}}' }],
  stamps: { input: 'stamps', goal: 8 },
  ...over,
});
const passJson = (label = 'Tier') => ({
  storeCard: { secondaryFields: [{ key: 'tierField', label }] },
});

describe('summarizeVersion', () => {
  it('reads the Tier field, its bound input and the goal', () => {
    expect(summarizeVersion(manifest(), passJson())).toEqual({
      tier: true,
      memberTier: true,
      tierBound: true,
      goal: 8,
    });
  });

  it('flags a missing field, a loose binding, an optional input and a default goal', () => {
    expect(summarizeVersion(manifest(), passJson('Other')).tier).toBe(false);
    expect(summarizeVersion(manifest({ bindings: [] }), passJson()).tierBound).toBe(false);
    expect(summarizeVersion(manifest({ sample: {} }), passJson()).memberTier).toBe(false);
    expect(summarizeVersion(manifest({ stamps: { input: 'stamps' } }), passJson()).goal).toBe(10);
  });
});

describe('template-version adapter', () => {
  const scope = { orgId: 'org1' };
  let qc: QueryClient;
  const answer = (startedAt: number | null, versions: Record<string, unknown>[]) =>
    h.get.mockImplementation(async (path: string) => {
      if (path === '/api/v1/practice')
        return { items: [{ kind: 'template', id: 'tpl1', piece: 'template' }], startedAt };
      if (path === '/api/v1/templates/tpl1') return { versions };
      return { manifest: manifest(), passJson: passJson() };
    });
  beforeEach(() => {
    h.get.mockReset();
    qc = new QueryClient();
    qc.setQueryData(['session'], { authenticated: true, user: { id: 'me' } });
  });

  it('keeps only my versions saved after the lesson started', async () => {
    answer(1000, [
      { version: 'v1', createdAt: 900, createdBy: 'me' },
      { version: 'v2', createdAt: 1500, createdBy: 'someone' },
      { version: 'v3', createdAt: 1600, createdBy: 'me' },
    ]);
    const rows = await adapter.refresh(qc, scope);
    expect(rows.map((r) => r.id)).toEqual(['tpl1:v3']);
    expect(rows[0]).toMatchObject({ templateId: 'tpl1', tier: true, tierBound: true, goal: 8 });
    expect(adapter.read(qc, scope)).toEqual(rows);
  });

  it('reads nothing while the start is not stamped, or when signed out', async () => {
    answer(null, [{ version: 'v3', createdAt: 1600, createdBy: 'me' }]);
    expect(await adapter.refresh(qc, scope)).toEqual([]);
    qc.setQueryData(['session'], { authenticated: false });
    answer(1000, [{ version: 'v3', createdAt: 1600, createdBy: 'me' }]);
    expect(await adapter.refresh(qc, scope)).toEqual([]);
  });
});
