import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COMMON_TRIGGERS,
  configProblems,
  currentVersionId,
  deployedVersionId,
  servesAtFull,
  sharedImports,
} from './aux-workers.ts';

const ok = {
  name: 'w',
  main: 'src/index.ts',
  account_id: 'acct',
  workers_dev: false,
  preview_urls: false,
  d1_databases: [
    { binding: 'DB', database_name: 'w', database_id: '2f45d954-834e-4ba1-baf0-164655b9b98c' },
  ],
};

const main = { accountId: 'acct', idpOrigin: 'https://id.example' };

describe('configProblems', () => {
  it('accepts a real config', () => expect(configProblems('w', ok, main)).toEqual([]));
  it('refuses placeholder ids, vars and a name that is not the folder', () => {
    const bad = {
      ...ok,
      name: 'x',
      vars: { A: '<fill me>' },
      d1_databases: [
        { binding: 'DB', database_name: 'w', database_id: '00000000-0000-0000-0000-000000000000' },
      ],
    };
    expect(configProblems('w', bad, main)).toHaveLength(3);
  });
});

describe('configProblems exposure and per-Worker rules', () => {
  it('refuses public exposure and a foreign account', () => {
    const bad = {
      ...ok,
      workers_dev: true,
      preview_urls: undefined,
      routes: [{}],
      account_id: 'x',
    };
    expect(configProblems('w', bad, main)).toHaveLength(4);
    expect(configProblems('w', { ...ok, route: 'a/*' }, main)).toHaveLength(1);
  });
  it('holds polaris-binding to its table', () => {
    const good = {
      ...ok,
      name: 'polaris-binding',
      vars: { POCKET_ID_ORIGIN: main.idpOrigin },
      services: [{ binding: 'POLARIS', service: 'pocket-id' }],
      observability: { traces: { enabled: false } },
    };
    expect(configProblems('polaris-binding', good, main)).toEqual([]);
    const bad = {
      ...good,
      vars: { POCKET_ID_ORIGIN: 'https://evil' },
      services: [],
      observability: { traces: { enabled: true } },
    };
    expect(configProblems('polaris-binding', bad, main)).toHaveLength(3);
  });
});

describe('change detection', () => {
  it('triggers on a root tsconfig', () => expect(COMMON_TRIGGERS).toContain('tsconfig*.json'));
  it('sees bare side-effect imports', () => {
    const root = mkdtempSync(join(tmpdir(), 'aux-'));
    mkdirSync(join(root, 'workers/w'), { recursive: true });
    mkdirSync(join(root, 'src/shared'), { recursive: true });
    writeFileSync(join(root, 'workers/w/index.ts'), "import '../../src/shared/side';\n");
    expect(sharedImports(root, 'w')).toEqual(['src/shared']);
    rmSync(root, { recursive: true });
  });
});

describe('deploy output', () => {
  it('reads the version id of the last deploy entry', () => {
    const file = ['{"type":"wrangler-session"}', '{"type":"deploy","version_id":"v1"}'].join('\n');
    expect(deployedVersionId(file)).toBe('v1');
    expect(deployedVersionId('')).toBeNull();
  });
  it('reads the version serving now, or null', () => {
    const list = JSON.stringify([
      { created_on: '2026-01-02', versions: [{ version_id: 'v2', percentage: 100 }] },
      { created_on: '2026-01-01', versions: [{ version_id: 'v1', percentage: 100 }] },
    ]);
    expect(currentVersionId(list)).toBe('v2');
    expect(currentVersionId('[]')).toBeNull();
    expect(currentVersionId('nope')).toBeNull();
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
