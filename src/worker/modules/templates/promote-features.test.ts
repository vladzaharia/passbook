import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fakeAuth,
  fixtures,
  makeEnv,
  makeOrg,
  makeSession,
  makeUser,
  type OrgRow,
} from '../../../../test/helpers/index.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import {
  TemplateApprovalSchema,
  TemplateCandidateSchema,
} from '../../../shared/contracts/template-releases.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { basicPackage, passJson, zipOf } from './package/fixtures.ts';
import { fakeAssets, importZip } from './testing.ts';
import { passJsonFeatures, versionFeatures } from './version-features.ts';

const ORIGIN = 'https://wallet.test';
const auth = fakeAuth(ORIGIN);
let env: AppEnv;
let clock: ManualClock;
let app: ReturnType<typeof createApp>;
let f: ReturnType<typeof fixtures>;

const LOCATIONS = { locations: [{ latitude: 47.6, longitude: -122.3 }] };
const BEACONS = { beacons: [{ proximityUUID: '8DEEFBB9-F738-4297-8040-96668BB44281' }] };

const manifest = (name: string) => ({
  schema: 1,
  name,
  inputs: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
  sample: { name: 'Alex' },
  bindings: [{ to: { field: 'name' }, value: '{{name}}' }],
  display: { title: '{{name}}' },
});

const set = (orgId: string, key: string, value: unknown) =>
  run(
    env.DB,
    'INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, 1)',
    [orgId, key, JSON.stringify(value)],
  );

beforeAll(async () => {
  clock = new ManualClock();
  env = await makeEnv({
    ASSETS: fakeAssets(),
    CF_VERSION: { id: 'default-worker', tag: '', timestamp: '9990-01-01T00:00:00Z' },
  });
  f = fixtures(env, clock);
  app = createApp({ stores: { ...auth.stores, sessions: createSessionStore(env, clock) }, clock });
});

const post = (path: string, body: unknown, headers: Record<string, string>, mode: Mode) =>
  app.request(
    `${ORIGIN}/api/v1/templates${path}`,
    {
      method: 'POST',
      headers: {
        ...headers,
        'content-type': 'application/json',
        ...(mode === 'test' ? { 'x-passbook-mode': 'test' } : {}),
      },
      body: JSON.stringify(body),
    },
    env,
  );

/** A version released in Test, ready to promote. */
async function released(
  org: OrgRow,
  headers: Record<string, string>,
  userId: string,
  pass: Record<string, unknown>,
) {
  const name = `Promote ${f.ids.token(4)}`;
  const up = await importZip(env, clock, {
    orgId: org.id,
    createdBy: userId,
    name,
    zip: zipOf(
      basicPackage({ 'wallet.template.json': JSON.stringify(manifest(name)) }, passJson(pass)),
    ),
  });
  if (!up.result) throw new Error('Import failed');
  const { templateId, version } = up.result;
  const scope = (mode: Mode) => ({ orgId: org.id, mode, provider: 'apple' as const });
  const cand = TemplateCandidateSchema.parse(
    await (
      await post(`/${templateId}/candidates`, { ...scope('test'), version }, headers, 'test')
    ).json(),
  );
  const approval = TemplateApprovalSchema.parse(
    await (
      await post(
        `/${templateId}/candidates/${cand.id}/approve`,
        { ...scope('test'), candidateHash: cand.candidateHash, alone: true },
        headers,
        'test',
      )
    ).json(),
  );
  const rel = await post(
    `/${templateId}/releases`,
    {
      ...scope('test'),
      candidateId: cand.id,
      approvalId: approval.id,
      candidateHash: cand.candidateHash,
      expectedGeneration: 0,
    },
    headers,
    'test',
  );
  expect(rel.status).toBe(201);
  return {
    templateId,
    promote: () =>
      post(`/${templateId}/candidates/promote`, { ...scope('live'), version }, headers, 'live'),
    /** The direct route to a Live candidate: the same re-check as Go live. */
    candidateLive: () =>
      post(`/${templateId}/candidates`, { ...scope('live'), version }, headers, 'live'),
  };
}

async function owner() {
  const org = await makeOrg(f);
  const user = await makeUser(f);
  const now = clock.now();
  const inv = f.ids.id();
  const roles = JSON.stringify(['org_admin']);
  await run(
    env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     SELECT ?, ?, primary_email, ?, ?, ?, ?, ? FROM users WHERE id = ?`,
    [inv, org.id, roles, f.ids.token(), now, now + 3600_000, now, user.id],
  );
  await run(
    env.DB,
    `INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [f.ids.id(), org.id, user.id, inv, roles, now],
  );
  const session = await makeSession(f, { userId: user.id, roles: ['user'] });
  return { org, userId: user.id, headers: session.headers };
}

describe('promote to Live re-checks pass features', () => {
  it.each([
    ['passes.locations', 0, LOCATIONS],
    ['passes.beacons', 0, BEACONS],
    ['templates.stylesBlocked', ['generic'], {}],
  ])('refuses without %s, promotes when the Live plan has it', async (key, off, pass) => {
    const refusedOrg = await owner();
    const okOrg = await owner();
    for (const o of [refusedOrg, okOrg]) {
      for (const k of ['passes.locations', 'passes.beacons']) await set(o.org.id, k, 1);
      await set(o.org.id, 'templates.stylesBlocked', []);
    }
    const r = await released(refusedOrg.org, refusedOrg.headers, refusedOrg.userId, pass);
    await set(refusedOrg.org.id, key, off);
    const refused = await r.promote();
    await expectProblem(refused, 403, 'FEATURE_NOT_INCLUDED');
    expect(((await refused.json()) as { feature?: string }).feature).toBe(key);
    const ok = await released(okOrg.org, okOrg.headers, okOrg.userId, pass);
    expect((await ok.promote()).status).toBe(201);
  });
});

describe('a Live candidate re-checks pass features too', () => {
  it('refuses a version using locations without the Live plan, on the direct route', async () => {
    const o = await owner();
    await set(o.org.id, 'passes.locations', 1);
    await set(o.org.id, 'passes.beacons', 1);
    await set(o.org.id, 'templates.stylesBlocked', []);
    const r = await released(o.org, o.headers, o.userId, LOCATIONS);
    await set(o.org.id, 'passes.locations', 0);
    const refused = await r.candidateLive();
    await expectProblem(refused, 403, 'FEATURE_NOT_INCLUDED');
    await set(o.org.id, 'passes.locations', 1);
    expect((await r.candidateLive()).status).toBe(201);
  });
});

describe('the Live plan is enforced in the write', () => {
  it.each(['promote', 'candidateLive'] as const)(
    'refuses on %s when the plan drops the feature after the pre-read',
    async (route) => {
      const o = await owner();
      await set(o.org.id, 'passes.locations', 1);
      await set(o.org.id, 'passes.beacons', 1);
      await set(o.org.id, 'templates.stylesBlocked', []);
      const r = await released(o.org, o.headers, o.userId, LOCATIONS);
      const real = env.DB;
      let armed = true;
      let writing = false;
      env.DB = new Proxy(real, {
        get(t, p) {
          if (p === 'prepare')
            return (sql: string) => {
              if (sql.includes('INSERT INTO template_candidates')) writing = true; // sql-shape
              return t.prepare(sql);
            };
          if (p === 'batch')
            return async (...a: Parameters<D1Database['batch']>) => {
              if (armed && writing) {
                armed = false;
                await set(o.org.id, 'passes.locations', 0);
              }
              return t.batch(...a);
            };
          const v = Reflect.get(t, p);
          return typeof v === 'function' ? v.bind(t) : v;
        },
      });
      let refused: Response;
      try {
        refused = await r[route]();
      } finally {
        env.DB = real;
      }
      expect(armed).toBe(false);
      await expectProblem(refused, 403, 'FEATURE_NOT_INCLUDED');
      const rows = await real
        .prepare(
          "SELECT COUNT(*) AS n FROM template_candidates WHERE template_id = ? AND mode = 'live'",
        )
        .bind(r.templateId)
        .first<{ n: number }>();
      expect(rows?.n).toBe(0);
    },
  );
});

describe('version features', () => {
  it('reads pass.json relevance and style, and behaviors', () => {
    expect(passJsonFeatures({ generic: {}, ...LOCATIONS, ...BEACONS })).toEqual([
      { key: 'passes.locations' },
      { key: 'passes.beacons' },
      { key: 'templates.stylesBlocked', want: 'generic' },
    ]);
    expect(passJsonFeatures({ locations: [], beacons: [] })).toEqual([]);
    expect(
      versionFeatures({
        passJson: { boardingPass: {} },
        manifest: {
          lookups: { venues: { a: { latitude: 1, longitude: 2 } } },
          behaviors: [
            { use: 'venue-locations', config: { venues: 'venues' } },
            { use: 'beacons', config: { beacons: [{ proximityUUID: 'x' }] } },
          ],
        },
      }),
    ).toEqual([
      { key: 'templates.stylesBlocked', want: 'boardingPass' },
      { key: 'passes.locations' },
      { key: 'passes.beacons' },
    ]);
  });

  it('counts a behavior only when its config yields a location or a beacon', () => {
    const empty = {
      lookups: { venues: {} },
      behaviors: [
        { use: 'venue-locations', config: { venues: 'venues' } },
        { use: 'venue-locations' },
        { use: 'beacons', config: { beacons: [] } },
        { use: 'beacons' },
      ],
    };
    expect(versionFeatures({ passJson: {}, manifest: empty })).toEqual([]);
    expect(
      versionFeatures({
        passJson: {},
        manifest: { behaviors: [{ use: 'beacons', config: { input: 'tags' } }] },
      }),
    ).toEqual([{ key: 'passes.beacons' }]);
  });

  it('needs nfc.wallet only when the manifest enables NFC', () => {
    const of = (nfc: unknown) => versionFeatures({ passJson: {}, manifest: { nfc } });
    expect(of({ enabled: true })).toEqual([{ key: 'nfc.wallet' }]);
    expect(of({ enabled: false })).toEqual([]);
    expect(of(undefined)).toEqual([]);
  });
});
