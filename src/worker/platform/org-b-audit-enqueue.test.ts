import { beforeAll, describe, expect, it } from 'vitest';
import { makeTemplate, persistTemplate } from '../../../test/helpers/index.ts';
import { createFakeQueue, type FakeWorkflow } from '../modules/passes/pass-test-fixtures.ts';
import { run } from './db.ts';
import {
  type AuditCase,
  type AuditWorld,
  asSso,
  auditWorld,
  dbDigest,
  expectRefusedInOrgB,
  memberOf,
} from './org-b-audit-test-fixtures.ts';

// Item 10: a sign-on session for org A starts a bulk reissue, an import commit or a broadcast against org B.
// A sign-on session is scope-refused (403) before the org lookup; a plain member of org A only is refused by the
// org membership check (403 FORBIDDEN). Either way no row is written and nothing reaches the queue or the workflows.
const workflow = (): FakeWorkflow => {
  const wf: FakeWorkflow = {
    created: [],
    async create(options) {
      wf.created.push(options);
      return { id: options.id };
    },
  };
  return wf;
};
const queue = createFakeQueue();
const bulk = workflow();
const broadcast = workflow();
let w: AuditWorld;
let tplA: string;
let tplB: string;
let importB: string;
let importA: string;

const sent = () => ({
  queue: queue.sent.length,
  bulk: bulk.created.length,
  bc: broadcast.created.length,
});

beforeAll(async () => {
  w = await auditWorld({
    JOBS: queue as unknown as Queue,
    BULK_REISSUE: bulk as unknown as Workflow,
    BROADCAST: broadcast as unknown as Workflow,
  });
  const a = makeTemplate({ orgId: w.orgA, id: `tpl-a-${crypto.randomUUID()}` });
  const b = makeTemplate({ orgId: w.orgB, id: `tpl-b-${crypto.randomUUID()}` });
  await persistTemplate(w.f, a.resolved, { registry: a.registry });
  await persistTemplate(w.f, b.resolved, { registry: b.registry });
  tplA = a.resolved.id;
  tplB = b.resolved.id;
  importA = crypto.randomUUID();
  importB = crypto.randomUUID();
  for (const [id, orgId, tpl] of [
    [importA, w.orgA, tplA],
    [importB, w.orgB, tplB],
  ] as const)
    await run(
      w.env.DB,
      `INSERT INTO pass_imports (id, org_id, mode, template_id, source_kind, source_name, state, created_by, created_at, expires_at)
       VALUES (?, ?, 'live', ?, 'file', 'f.csv', 'mapping', ?, ?, ?)`,
      [id, orgId, tpl, w.userId, 1, 9_999_999_999_999],
    );
}, 60_000);

const cases = (orgId: string): AuditCase[] => {
  const p = '/api/v1';
  const msg = (o: string, t: string): AuditCase => ({
    method: 'POST',
    path: `${p}/broadcasts`,
    body: {
      orgId: o,
      kind: 'message',
      send: 'now',
      target: { templateIds: [t] },
      patch: { message: 'Hi' },
    },
  });
  return [
    {
      method: 'POST',
      path: `${p}/passes/bulk-reissue`,
      body: { orgId, templateId: tplB, cause: 'template_upgrade' },
      scopeRefused: true,
    },
    {
      method: 'POST',
      path: `${p}/passes/bulk-reissue`,
      body: { orgId, templateId: tplB, cause: 'resign' },
      scopeRefused: true,
    },
    {
      method: 'POST',
      path: `${p}/pass-imports/${importB}/commit?orgId=${orgId}`,
      body: { skipInvalid: true, email: false },
      scopeRefused: true,
    },
    { ...msg(orgId, tplB), scopeRefused: true },
  ];
};

describe('enqueue entry points refuse org B', () => {
  it('org B named: scope-refused 403, no write, nothing enqueued', async () => {
    const before = sent();
    for (const c of cases(w.orgB)) await expectRefusedInOrgB(w, c);
    expect(sent()).toEqual(before);
  });

  it("org B's template and import under org A: scope-refused 403, no write, nothing enqueued", async () => {
    const before = sent();
    for (const c of cases(w.orgA)) await expectRefusedInOrgB(w, c);
    expect(sent()).toEqual(before);
  });

  it('org A is refused the same way by a sign-on session, and passes the org check as a member', async () => {
    const sso = await asSso(w, cases(w.orgA)[1] as AuditCase);
    expect(sso.status).toBe(403);
    const as = async (path: string, body: unknown) =>
      w.app.request(
        path,
        {
          method: 'POST',
          headers: { ...w.fake.user(w.userId), 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        w.env,
      );
    const reissue = await as('/api/v1/passes/bulk-reissue', {
      orgId: w.orgA,
      templateId: tplA,
      cause: 'resign',
    });
    const commit = await as(`/api/v1/pass-imports/${importA}/commit?orgId=${w.orgA}`, {
      skipInvalid: true,
      email: false,
    });
    const send = await as('/api/v1/broadcasts', {
      orgId: w.orgA,
      kind: 'message',
      send: 'draft',
      target: { templateIds: [tplA] },
      patch: { message: 'Hi' },
    });
    expect({ reissue: reissue.status, commit: commit.status, send: send.status }).toEqual({
      reissue: 202,
      commit: 409,
      send: 404,
    });
    // Org A reaches template resolution; org B's request never gets that far.
    expect(((await send.json()) as { code: string }).code).toBe('TEMPLATE_NOT_FOUND');
    expect(bulk.created.length).toBeGreaterThan(0);
  });

  it('a member of org A only is refused org B targets (403 FORBIDDEN), nothing enqueued and no row written', async () => {
    const userId = await memberOf(w, w.orgA);
    // One session, used once up front so its user and session rows exist before the digest.
    const session = w.fake.user(userId);
    await w.app.request(`/api/v1/orgs/${w.orgA}/roles`, { headers: session }, w.env);
    const as = (path: string, body: unknown) =>
      w.app.request(
        path,
        {
          method: 'POST',
          headers: { ...session, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        w.env,
      );
    const targets: [string, string, unknown][] = [
      [
        'reissue',
        '/api/v1/passes/bulk-reissue',
        { orgId: w.orgB, templateId: tplB, cause: 'resign' },
      ],
      [
        'commit',
        `/api/v1/pass-imports/${importB}/commit?orgId=${w.orgB}`,
        { skipInvalid: true, email: false },
      ],
      [
        'send',
        '/api/v1/broadcasts',
        {
          orgId: w.orgB,
          kind: 'message',
          send: 'now',
          target: { templateIds: [tplB] },
          patch: { message: 'Hi' },
        },
      ],
    ];
    const before = sent();
    const digest = await dbDigest(w.env.DB);
    const got: Record<string, string> = {};
    for (const [name, path, body] of targets) {
      const res = await as(path, body);
      got[name] = `${res.status} ${((await res.json()) as { code: string }).code}`;
    }
    const forbidden = '403 FORBIDDEN';
    expect(got).toEqual({ reissue: forbidden, commit: forbidden, send: forbidden });
    expect(sent()).toEqual(before);
    expect(await dbDigest(w.env.DB)).toBe(digest);
    // The same member passes the org check in its own org, so the 403 above is org B's.
    const own = await as('/api/v1/passes/bulk-reissue', {
      orgId: w.orgA,
      templateId: tplA,
      cause: 'resign',
    });
    // 409: the earlier org A reissue still holds the template; either way the handler ran.
    expect([202, 409]).toContain(own.status);
  });
});
