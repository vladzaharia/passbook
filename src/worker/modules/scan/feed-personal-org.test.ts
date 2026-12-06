import { expect, it } from 'vitest';
import { fakeAuth, makeUser, withoutTrigger } from '../../../../test/helpers/index.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { createScannerStore } from './auth-store.ts';
import { codeOf, key, ORIGIN, setupScanKit } from './test-kit.ts';

type Feed = { items: { id: string }[] };

it('a platform key feed omits the scans of a personal organization', async () => {
  const kit = await setupScanKit();
  const templateId = await kit.scanTemplate('Feed', {
    actions: [{ id: 'check_in', label: 'Entry', kind: 'check_in', repeat: 'always' }],
  });
  const scanner = await kit.scanner({ templateIds: [templateId] });
  const pass = await kit.scanPass(templateId, { memberName: 'Holder' });
  const response = await kit.post(scanner.headers, '/actions', {
    idempotencyKey: key(),
    input: codeOf(pass),
    clientTs: kit.clock.now(),
    actionId: 'check_in',
  });
  const outcome = (await response.json()) as ScanOutcome;
  expect(outcome.kind).toBe('ok');

  const fake = fakeAuth(ORIGIN);
  fake.bindApiKeys(kit.env, kit.clock);
  const platform = fake.apiKey({ orgId: null, scopes: ['scans:read'] });
  const orgBound = fake.apiKey({ orgId: kit.org.id, scopes: ['scans:read'] });
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  const feed = async (path: string, headers: Record<string, string>) => {
    const res = await app.request(`${ORIGIN}/api/v1/scans${path}`, { headers }, kit.env);
    expect(res.status).toBe(200);
    return ((await res.json()) as Feed).items.map((i) => i.id);
  };
  const named = `?orgId=${kit.org.id}`;

  expect(await feed('', platform)).toContain(outcome.scanId);
  expect(await feed(named, platform)).toContain(outcome.scanId);

  const owner = await makeUser(kit.fx);
  await withoutTrigger(kit.env.DB, 'orgs_personal_fixed', () =>
    run(kit.env.DB, 'UPDATE orgs SET personal_user_id = ? WHERE id = ?', [owner.id, kit.org.id]),
  );

  expect(await feed('', platform)).toEqual([]);
  expect(await feed(named, platform)).toEqual([]);
  // An org-bound key is unaffected: it is not a platform key.
  expect(await feed('', orgBound)).toContain(outcome.scanId);
});
