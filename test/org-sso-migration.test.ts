import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { first, run } from '../src/worker/platform/db.ts';
import { fixtures, makeEnv, makeOrg } from './helpers/index.ts';

const MIGRATION = '0598_org_sso_config.sql';
type Migration = { name: string; queries: string[] };
const migration = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS.find((m) =>
  m.name.endsWith(MIGRATION),
);

describe('org sign-on config migration', () => {
  it('creates the tables, one config per org, and one verified owner per domain', async () => {
    expect(migration).toBeDefined();
    const f = fixtures(await makeEnv());
    const a = await makeOrg(f);
    const b = await makeOrg(f);
    const cfg = (id: string, orgId: string) =>
      run(
        f.env.DB,
        `INSERT INTO org_sso_configs (id, org_id, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at, updated_at)
         VALUES (?, ?, 'https://i', 'c', 1, x'00', x'00', x'00', 'u', 1, 1)`,
        [id, orgId],
      );
    await cfg('c1', a.id);
    await cfg('c2', b.id);
    await expect(cfg('c3', a.id)).rejects.toThrow();
    const dom = (id: string, cfgId: string, orgId: string, verified: number | null) =>
      run(
        f.env.DB,
        `INSERT INTO org_sso_domains (id, org_id, config_id, domain, token, verified_at, created_at)
         VALUES (?, ?, ?, 'example.com', 't', ?, 1)`,
        [id, orgId, cfgId, verified],
      );
    await dom('d1', 'c1', a.id, 1);
    await dom('d2', 'c2', b.id, null);
    await expect(dom('d3', 'c2', b.id, 2)).rejects.toThrow();
    const row = await first<{ state: string; version: number }>(
      f.env.DB,
      "SELECT state, version FROM org_sso_configs WHERE id = 'c1'",
    );
    expect(row).toEqual({ state: 'draft', version: 1 });
  });
});
