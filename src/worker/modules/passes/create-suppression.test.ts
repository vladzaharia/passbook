import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { isHolderSuppressed, suppressHolder } from '../holders/repo-suppressions.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from './tenant-test-fixtures.ts';

let kit: Kit;
let auth: TenantTestAuth;
const email = (n: string) => `${n}-${kit.org.id.slice(-6)}@example.test`;

beforeAll(async () => {
  kit = await setupKit();
  auth = await setupTenantTestAuth(kit);
});

const suppressed = async (who: string) => {
  await suppressHolder(jobCtxOf(kit), kit.org.id, who, null);
  expect(await isHolderSuppressed(kit.env, kit.org.id, who)).toBe(true);
};

describe('create lifts an erasure suppression only for a tenant', () => {
  it('lifts it when a tenant adds the person by hand', async () => {
    const who = email('tenant');
    await suppressed(who);
    const release = kit.liveRelease;
    if (!release) throw new Error('release');
    const app = createApp({ stores: auth.stores, clock: kit.clock });
    const res = await app.request(
      'https://wallet.test/api/v1/passes',
      {
        method: 'POST',
        headers: { ...auth.admin(), 'content-type': 'application/json' },
        body: JSON.stringify({
          orgId: kit.org.id,
          templateId: kit.template.id,
          templateVersion: release.version,
          releaseId: release.id,
          releaseGeneration: release.generation,
          mode: 'live',
          input: { memberName: 'Ana' },
          holderEmail: who,
        }),
      },
      kit.env,
    );
    expect(res.status).toBe(201);
    expect(await isHolderSuppressed(kit.env, kit.org.id, who)).toBe(false);
  });

  it('keeps it for a system create', async () => {
    const who = email('system');
    await suppressed(who);
    await kit.pass({ holderEmail: who });
    expect(await isHolderSuppressed(kit.env, kit.org.id, who)).toBe(true);
  });
});
