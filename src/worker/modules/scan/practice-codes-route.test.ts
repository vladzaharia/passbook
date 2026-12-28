import { expect, it } from 'vitest';
import { fakeRateLimiter, makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { Pass } from '../passes/repo.ts';
import { startRolling } from '../passes/rolling-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { syncDeviceKit } from './practice-device.ts';
import {
  liveSession as baseSession,
  headers,
  staffMember,
  sync,
} from './practice-test-fixtures.ts';
import {
  kit,
  setupPairingAuthorityFixture,
  templateId,
} from './repo-pairing-authority-split-test-fixtures.ts';
import { revealedCode } from './scan-code-test-fixtures.ts';

setupPairingAuthorityFixture();

const PATH = '/practice-kit/codes';
/** A session's settings as a device reads them: sign-in on, so the signed-in person is bound. */
const SETTINGS = JSON.stringify({
  flow: 'auto',
  defaultActionId: null,
  roleWithoutSignIn: 'door',
  staffSignIn: true,
  letInAgain: 'anyone',
  reader: 'none',
  lookup: true,
  offline: false,
  dailyAmount: null,
});

async function liveSession(...args: Parameters<typeof baseSession>) {
  const id = await baseSession(...args);
  await run(kit.env.DB, 'UPDATE scanning_sessions SET settings=? WHERE id=?', [SETTINGS, id]);
  return id;
}
type Body = { personas: { personaId: string; practiceCode: string }[] };

async function mirror() {
  const sessionId = await liveSession();
  const { body } = await sync(await headers(), sessionId);
  return { liveSessionId: sessionId, testSessionId: body.testSessionId };
}

/** A scanner row paired to `sessionId`, with `staffId` signed in. */
async function device(
  sessionId: string,
  opts: { mode?: 'live' | 'test'; staffId?: string; orgId?: string } = {},
) {
  const orgId = opts.orgId ?? kit.org.id;
  const mode = opts.mode ?? 'test';
  const s = await makeScanner(kit.fx, {
    orgId,
    mode,
    staffId: opts.staffId,
    settings: { staffSignIn: true },
  });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     VALUES (?,?,?,?,'phone','phone','{}')`,
    [s.id, sessionId, orgId, mode],
  );
  return s.headers;
}

/** A signed-in person on a Test device paired to a kit's mirror, with their passes claimed. */
async function ready() {
  const m = await mirror();
  const staffId = await staffMember('Dee');
  await syncDeviceKit(kit.ctx, {
    principal: 'scanner',
    orgId: kit.org.id,
    mode: 'test',
    actor: { type: 'scanner', id: 'scanner-codes' },
    staff: { id: staffId, role: 'door' },
    terminal: false,
    scanningSession: { id: m.testSessionId, status: 'active', updatedAt: 0 },
  } as unknown as ScanActor);
  return { ...m, staffId, headers: await device(m.testSessionId, { staffId }) };
}

const refusal = async (res: Response) => {
  const { requestId: _drop, ...rest } = (await res.json()) as Record<string, unknown>;
  // The request id and the CSP nonce are minted per response.
  const headers = [...res.headers.entries()]
    .filter(([k]) => k !== 'x-request-id')
    .map(([k, v]) => [k, v.replace(/'nonce-[^']*'/g, "'nonce-x'")])
    .sort();
  return { status: res.status, rest, headers };
};

it('answers the persona and code of the kit, with no store', async () => {
  const r = await ready();
  const res = await kit.get(r.headers, PATH);
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  const body = (await res.json()) as Body;
  expect(body.personas.length).toBeGreaterThan(0);
  for (const c of body.personas)
    expect(Object.keys(c).sort()).toEqual(['personaId', 'practiceCode']);
  const rows = await all<{ id: string; mode: string; scan_code: string }>(
    kit.env.DB,
    `SELECT p.id,p.mode,p.scan_code FROM scan_practice_passes pp JOIN passes p ON p.id=pp.pass_id
     WHERE pp.live_session_id=? AND pp.archived_at IS NULL`,
    [r.liveSessionId],
  );
  const registered = new Map<string, { mode: string; digest: string }>();
  for (const x of rows)
    registered.set(await revealedCode(kit, x.id), { mode: x.mode, digest: x.scan_code });
  for (const c of body.personas) {
    expect(c.practiceCode).toMatch(/^[A-Z2-7]{26}$/);
    const issued = registered.get(c.practiceCode);
    expect(issued?.mode).toBe('test');
    expect(await sha256Hex(c.practiceCode)).toBe(issued?.digest);
  }
});

it('refuses a Live-paired device with the same answer as every other refusal', async () => {
  const r = await ready();
  const other = await makeOrg(kit.fx);
  const otherLive = await liveSession({ templateIds: [] }, other.id);
  const unmirrored = await kit.scanner({ mode: 'test' });
  const plainTest = await liveSession();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     VALUES ('plain-test',?,'test','Plain','active',?,?,'UTC',1,1)`,
    [kit.org.id, JSON.stringify({ templateIds: [templateId] }), SETTINGS],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode) VALUES (?,?,?,'test')`,
    [unmirrored.id, 'plain-test', kit.org.id],
  );
  const terminal = await makeScanner(kit.fx, {
    orgId: kit.org.id,
    mode: 'test',
    kind: 'terminal',
    staffId: r.staffId,
  });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode) VALUES (?,?,?,'test')`,
    [terminal.id, r.testSessionId, kit.org.id],
  );
  const cases: Record<string, Record<string, string>> = {
    terminal: terminal.headers,
    live: await device(r.liveSessionId, { mode: 'live', staffId: r.staffId }),
    liveOtherSession: await device(plainTest, { mode: 'live', staffId: r.staffId }),
    otherOrg: await device(otherLive, { orgId: other.id, mode: 'live' }),
    // the same refusal when the other org's device has someone signed in
    otherOrgStaff: await device(otherLive, {
      orgId: other.id,
      mode: 'live',
      staffId: await staffMember('Eli', other.id),
    }),
    noKit: unmirrored.headers,
    staffless: await device(r.testSessionId),
  };
  const seen: Record<string, unknown> = {};
  for (const [name, h] of Object.entries(cases)) {
    const out = await refusal(await kit.get(h, PATH));
    expect(out.status, name + JSON.stringify(out)).toBe(404);
    seen[name] = out;
  }
  const first = Object.values(seen)[0];
  for (const [name, out] of Object.entries(seen)) expect(out, name).toEqual(first);
  expect(JSON.stringify(first)).toContain('PRACTICE_CODES_NOT_FOUND');
});

it.each(['ended Test', 'ended Live', 'deleted Live'] as const)(
  'returns the Live refusal when a working mirror loses its session (%s)',
  async (change) => {
    const r = await ready();
    expect((await kit.get(r.headers, PATH)).status).toBe(200);
    const live = await device(r.liveSessionId, { mode: 'live', staffId: r.staffId });
    const baseline = await refusal(await kit.get(live, PATH));
    expect(baseline.status).toBe(404);
    expect(baseline.rest).toMatchObject({ code: 'PRACTICE_CODES_NOT_FOUND' });

    if (change === 'deleted Live') {
      await run(kit.env.DB, 'UPDATE scanning_sessions SET deleted_at=? WHERE id=?', [
        1,
        r.liveSessionId,
      ]);
    } else {
      await run(kit.env.DB, `UPDATE scanning_sessions SET status='ended' WHERE id=?`, [
        change === 'ended Test' ? r.testSessionId : r.liveSessionId,
      ]);
    }
    expect(await refusal(await kit.get(r.headers, PATH))).toEqual(baseline);
  },
);

it('leaves out a Test pass no kit registered, and a Live pass', async () => {
  const r = await ready();
  const stray = await kit.scanPass(templateId, {}, { mode: 'test' });
  const live = await kit.scanPass(templateId, {}, { mode: 'live' });
  const body = (await (await kit.get(r.headers, PATH)).json()) as Body;
  const codes = body.personas.map((c) => c.practiceCode);
  expect(codes).not.toContain(stray.scanCode);
  expect(codes).not.toContain(live.scanCode);
  expect(JSON.stringify(body)).not.toContain(live.scanCode ?? 'x');
});

it('leaves out a pass that has a rolling row', async () => {
  const r = await ready();
  const before = (await (await kit.get(r.headers, PATH)).json()) as Body;
  const target = await all<{ pass_id: string }>(
    kit.env.DB,
    `SELECT pass_id FROM scan_practice_passes WHERE live_session_id=? AND staff_id=? AND archived_at IS NULL LIMIT 1`,
    [r.liveSessionId, r.staffId],
  );
  const pass = { id: target[0]?.pass_id, orgId: kit.org.id } as unknown as Pass;
  await startRolling(kit as never, pass);
  const after = (await (await kit.get(r.headers, PATH)).json()) as Body;
  expect(after.personas.length).toBe(before.personas.length - 1);
});

it('limits reads per device', async () => {
  const r = await ready();
  const before = kit.env.RL_SCAN_LOOKUP;
  Object.assign(kit.env, { RL_SCAN_LOOKUP: fakeRateLimiter({ limit: 2 }) });
  try {
    expect((await kit.get(r.headers, PATH)).status).toBe(200);
    expect((await kit.get(r.headers, PATH)).status).toBe(200);
    expect((await kit.get(r.headers, PATH)).status).toBe(429);
  } finally {
    Object.assign(kit.env, { RL_SCAN_LOOKUP: before });
  }
});
