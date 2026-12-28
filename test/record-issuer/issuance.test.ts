import { expect, it, vi } from 'vitest';
import {
  AssignedCarrierSchema,
  CarrierStockSchema,
  CommissionedSchema,
} from '../../src/shared/contracts/carriers.ts';
import { TagJobSchema } from '../../src/shared/contracts/nfc-tag-jobs.ts';
import { RecordAssignmentsSchema } from '../../src/shared/contracts/record-assignments.ts';
import { RecordIssueResultSchema } from '../../src/shared/contracts/record-issue.ts';
import { createApp } from '../../src/worker/app.ts';
import { keysetFixture } from '../../src/worker/modules/nfc/keysets-test-fixtures.ts';
import { catalogFixture } from '../../src/worker/modules/nfc/record-catalog-test-fixtures.ts';
import { recordPass } from '../../src/worker/modules/nfc/record-issue-test-fixtures.ts';
import { toBase64Url } from '../../src/worker/platform/ids.ts';
import { createAuthStores } from '../../src/worker/stores.ts';
import { prepareRecordFiles, prepareRecordJob } from '../../tools/lib/test-record-files.ts';
import { issuer } from '../../workers/record-issuer/src/issuer.ts';
import { makeScanner } from '../helpers/index.ts';

vi.mock('../../src/worker/modules/nfc/tag-job-ring.ts', () => ({
  ringTagJob: vi.fn(async () => 1),
}));
vi.mock('../../src/worker/modules/scan/live.ts', async (orig) => ({
  ...(await orig<typeof import('../../src/worker/modules/scan/live.ts')>()),
  scanHub: () => ({ connected: async (ids: string[]) => ids }),
}));

it('takes an unassigned blank through issue, both approvals, private signing and confirmed read-back', async () => {
  const f = await keysetFixture();
  const i = await catalogFixture(f).issuer(true);
  const now = f.kit.clock.now();
  const pass = await recordPass(f, i.scope.orgId, true);
  const uid = '04aabbccddeeff';
  const pathToStock = `/orgs/${i.scope.orgId}/carriers`;
  const stockCall = (suffix: string, input?: object) =>
    f.call(i.admin.headers, input ? 'POST' : 'GET', pathToStock + suffix, input, 'test');
  const registration = await stockCall('', {
    blank: { uid },
    lotId: 'lot-02',
    condition: 'verified_stock',
  });
  expect(registration.status, await registration.clone().text()).toBe(200);
  const stock = CommissionedSchema.parse(await registration.json());
  const list = await stockCall(`/stock/${pass.id}`);
  expect(list.status, await list.clone().text()).toBe(200);
  expect(CarrierStockSchema.parse(await list.json())).toMatchObject({
    anonymous: true,
    cards: [
      { carrierId: stock.carrierId, expectedGeneration: 0, profile: 'basic', hint: stock.hint },
    ],
  });
  const loan = await stockCall('/issues', {
    carrierId: stock.carrierId,
    passId: pass.id,
    expectedGeneration: 0,
    kind: 'loan',
    expiresAt: now + 7_200_000,
  });
  expect(loan.status, await loan.clone().text()).toBe(200);
  const { bindingId } = AssignedCarrierSchema.parse(await loan.json());
  const response = await i.post('/assignments', { orgId: i.scope.orgId, passId: pass.id });
  expect(response.status).toBe(200);
  const { items } = RecordAssignmentsSchema.parse(await response.json());
  expect(items).toMatchObject([{ bindingId, hint: stock.hint }]);
  const batch = await prepareRecordFiles(items, i.scope.audience, i.scope.epoch, now);
  await i.approve('/trust', batch.trust);
  await i.approve('', batch.snapshot);
  const pin = batch.trust.keys.find((k) => k.purpose === 'record');
  const bytes = await crypto.subtle.exportKey('pkcs8', batch.recordKey);
  if (!pin || !(bytes instanceof ArrayBuffer)) throw new Error('Expected a Test key.');
  const config = JSON.stringify([
    { ...pin, scope: batch.trust.scope, privateKey: toBase64Url(new Uint8Array(bytes)) },
  ]);
  f.kit.env.RECORD_ISSUER = issuer(config, now);
  const { clock, env, fx } = f.kit;
  const scanner = await makeScanner(fx, {
    orgId: i.scope.orgId,
    mode: 'test',
    templateIds: [pass.templateId],
  });
  const app = createApp({ stores: (e) => createAuthStores(e, clock), clock });
  const scan = (method: string, path: string, body?: object) =>
    app.request(
      `https://wallet.test/api/v1/scan${path}`,
      {
        method,
        headers: { ...scanner.headers, 'content-type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
      },
      env,
    );
  const report = await scan('PUT', '/tag-devices/me', {
    tagWrite: {
      sources: [
        {
          source: 'builtin',
          transport: 'nfc',
          tiers: ['basic'],
          holdVerified: true,
          program: true,
          lockable: true,
        },
      ],
    },
  });
  expect(report.status).toBe(200);
  const create = (body: object, headers = i.admin.headers) =>
    f.call(headers, 'POST', '/tag-jobs', body, 'test');
  const input = {
    kind: 'write',
    binding: 'pass',
    lock: 'none',
    passId: pass.id,
    deviceId: scanner.id,
  };
  const compact = { ...input, compact: true };
  const operator = await f.member(i.scope.orgId, ['pass_operator'], now);
  expect((await create(compact, operator.headers)).status).toBe(403);
  expect((await create({ ...compact, lock: 'password' })).status).toBe(422);
  expect((await create({ ...compact, binding: 'user' })).status).toBe(422);
  const ordinary = TagJobSchema.parse(await (await create(input)).json());
  expect(ordinary.compact).toBeUndefined();
  expect(await (await scan('GET', '/tag-jobs/current')).json()).toMatchObject({
    job: { id: ordinary.id },
  });
  const prepare = (jobId: string) =>
    prepareRecordJob(
      {
        ...batch,
        jobId,
        bindingId,
        uid,
        chip: 'ntag213',
      },
      now,
    );
  expect((await i.post('/issue', await prepare(ordinary.id))).status).toBe(409);
  expect(
    (await f.call(i.admin.headers, 'POST', `/tag-jobs/${ordinary.id}/cancel`, {}, 'test')).status,
  ).toBe(200);
  const created = await create(compact);
  expect(created.status, await created.clone().text()).toBe(201);
  const pending = TagJobSchema.parse(await created.json());
  expect(pending).toMatchObject({ compact: true, state: 'pending' });
  expect(await (await scan('GET', '/tag-jobs/current')).json()).toEqual({ job: null });
  const path = `/tag-jobs/${pending.id}`;
  expect((await scan('POST', `${path}/shown`, {})).status).toBe(409);
  const job = await prepare(pending.id);
  const other = await i.post('/issue', { ...job, uid: '04aabbccdddddd' });
  expect(other.status).toBe(409);
  const issued = await i.post('/issue', job);
  expect(issued.status, await issued.clone().text()).toBe(200);
  const receipt = RecordIssueResultSchema.parse(await issued.json());
  expect(await (await i.post('/issue', job)).json()).toEqual(receipt);
  expect(await (await scan('GET', '/tag-jobs/current')).json()).toMatchObject({
    job: { id: pending.id, compact: true },
  });
  expect((await scan('POST', `${path}/shown`, {})).status).toBe(200);
  const read = {
    uid,
    source: 'native',
    type: 'type2',
    tech: 'a',
    chip: 'NTAG 213',
    capacity: 141,
    ndefWritable: true,
    locked: false,
  };
  const start = { read, idem: 'job-record-1' };
  expect((await scan('POST', `${path}/tags`, start)).status).toBe(409);
  const write = await scan('POST', `${path}/tags`, { ...start, compact: true });
  expect(write.status, await write.clone().text()).toBe(200);
  const image = await write.json<{
    id: string;
    payload: object;
    record: { id: string; bytes: string };
  }>();
  expect(image.record.id).toBe(receipt.recordId);
  const done = () =>
    scan('POST', `/tags/writes/${image.id}/complete`, {
      readback: {
        ...read,
        ndef: image.payload,
        record: { state: 'present', location: 'type2', bytes: image.record.bytes },
      },
      lockApplied: 'none',
    });
  const complete = await (await done()).json();
  expect(complete).toMatchObject({ state: 'completed' });
  expect(await (await done()).json()).toEqual(complete);
  expect(await (await scan('GET', '/tag-jobs/current')).json()).toEqual({ job: null });
  const view = await f.call(i.admin.headers, 'GET', path, undefined, 'test');
  expect(await view.json()).toMatchObject({ state: 'done', recordId: receipt.recordId });
});
