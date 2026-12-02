import { describe, expect, it } from 'vitest';
import { configProblems, deployedVersionId, servesAtFull } from './aux-workers.ts';

const ok = {
  name: 'w',
  main: 'src/index.ts',
  d1_databases: [
    { binding: 'DB', database_name: 'w', database_id: '2f45d954-834e-4ba1-baf0-164655b9b98c' },
  ],
};

describe('configProblems', () => {
  it('accepts a real config', () => expect(configProblems('w', ok)).toEqual([]));
  it('refuses placeholder ids, vars and a name that is not the folder', () => {
    const bad = {
      ...ok,
      name: 'x',
      vars: { A: '<fill me>' },
      d1_databases: [
        { binding: 'DB', database_name: 'w', database_id: '00000000-0000-0000-0000-000000000000' },
      ],
    };
    expect(configProblems('w', bad)).toHaveLength(3);
  });
});

describe('deploy output', () => {
  it('reads the version id of the last deploy entry', () => {
    const file = ['{"type":"wrangler-session"}', '{"type":"deploy","version_id":"v1"}'].join('\n');
    expect(deployedVersionId(file)).toBe('v1');
    expect(deployedVersionId('')).toBeNull();
  });
  it('wants the newest deployment at 100%', () => {
    const list = JSON.stringify([
      { created_on: '2026-01-01', versions: [{ version_id: 'old', percentage: 100 }] },
      { created_on: '2026-01-02', versions: [{ version_id: 'v1', percentage: 100 }] },
    ]);
    expect(servesAtFull(list, 'v1')).toBe(true);
    expect(servesAtFull(list, 'old')).toBe(false);
    expect(servesAtFull('nope', 'v1')).toBe(false);
  });
});
