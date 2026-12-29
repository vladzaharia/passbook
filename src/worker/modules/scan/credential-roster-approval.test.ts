import { expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import { ScanRosterSchema } from '../../../shared/contracts/scan-session.ts';
import { subjectsDigest } from '../../../shared/credential-offline-subjects.ts';
import { verifyCredentialRoster } from '../../../shared/credential-roster.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { catalogFixture } from '../nfc/record-catalog-test-fixtures.ts';
import { readyIssue } from '../nfc/record-issue-test-fixtures.ts';
import { compactWrite, prepareCompactJob } from '../nfc/record-write-test-fixtures.ts';

it('downloads a verified credential roster after two administrators approve a new Test policy', async () => {
  const f = await keysetFixture();
  const { env, clock, fx } = f.kit;
  const { issuer, signed } = catalogFixture(f);
  const i = await issuer();
  const reader = await makeScanner(fx, {
    orgId: i.scope.orgId,
    mode: 'test',
    settings: { offline: true, whenOffline: 'list', tags: { confirmBasic: 'none' } },
  });
  i.scope.audience = reader.id;
  const a = await readyIssue(f, i, signed, true);
  await run(env.DB, 'INSERT INTO scanner_templates(scanner_id,template_id) VALUES(?,?)', [
    reader.id,
    a.pass.templateId,
  ]);
  const writer = await prepareCompactJob(f, a);
  env.RECORD_ISSUER = a.custody;
  const response = await i.post('/issue', a.req);
  expect(response.status).toBe(200);
  const { recordId } = await response.json<{ recordId: string }>();
  const { start } = await compactWrite(a, writer);
  const hold = await start();
  const app = createApp({ stores: (e) => createAuthStores(e, clock), clock });
  const download = async () => {
    const reply = await app.request(
      'https://wallet.test/api/v1/scan/roster',
      { headers: reader.headers },
      env,
    );
    expect(reply.status, await reply.clone().text()).toBe(200);
    const { credentialDownload } = ScanRosterSchema.parse(await reply.json());
    if (!credentialDownload) throw new Error('Missing credential roster.');
    const { roster, anchor } = credentialDownload;
    return verifyCredentialRoster(roster, anchor, clock.now(), {
      scannerId: reader.id,
      audience: reader.id,
      generation: roster.manifest.generation,
      scopeKey: roster.manifest.scopeKey,
      floor: clock.now(),
      watermark: 1,
    });
  };
  expect((await download())?.subjects.size).toBe(0);
  expect((await hold.finish()).state).toBe('completed');
  const active = await download();
  expect(active?.subjects.size).toBe(1);
  expect(active?.subjects.values().next().value?.r).toBe(recordId);
});

it('installs one pair across concurrent approvals, retains usable keys and retires expired slots', async () => {
  const f = await keysetFixture();
  const { clock, env } = f.kit;
  const { issuer, signed, keys } = catalogFixture(f);
  const i = await issuer();
  const { orgId } = i.scope;
  const other = { ...i, scope: { ...i.scope, audience: 'another-door' } };
  const slots = () =>
    all<{ kid: number; purpose: string; valid_until: number }>(
      env.DB,
      "SELECT kid,purpose,valid_until FROM scan_tag_seal_keys WHERE org_id=? AND mode='test' ORDER BY kid",
      [orgId],
    );
  await i.approve('/trust', i.proposal);
  await other.approve('/trust', { ...i.proposal, scope: other.scope });
  expect(await slots()).toEqual([]);
  const digest = await subjectsDigest(i.scope, []);
  const [first] = await Promise.all([
    i.approve('', await signed(i, true, digest)),
    other.approve('', await signed(other, true, digest)),
  ]);
  const original = await slots();
  expect(original.map((key) => key.purpose)).toEqual(['roster', 'seal']);
  expect((await i.post(`/${first.id}/approve`, first.body, i.second.headers)).status).toBe(409);
  expect(await slots()).toEqual(original);

  const expires = original[0]?.valid_until;
  if (expires === undefined) throw new Error('Missing roster key.');
  clock.set(expires);
  const nextScope = { ...i.scope, audience: 'third-door' };
  const nextIssuer = { ...i, ...(await keys(nextScope)), scope: nextScope };
  const admin = await f.member(orgId, ['org_admin'], clock.now());
  const second = await f.member(orgId, ['org_admin'], clock.now());
  const approve = async (path: string, payload: unknown) => {
    const staged = await i.post(path, payload, admin.headers);
    expect(staged.status).toBe(200);
    const { id, digest } = await staged.json<{ id: string; digest: string }>();
    expect((await i.post(`${path}/${id}/approve`, { orgId, digest }, second.headers)).status).toBe(
      200,
    );
  };
  await approve('/trust', nextIssuer.proposal);
  await approve('', await signed(nextIssuer));
  const rotated = await slots();
  expect(rotated.slice(0, 2)).toEqual(original);
  expect(rotated.map((key) => key.kid)).toEqual([0, 1, 2, 3]);
});
