import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { admin, f, installOpsRig, rig, start } from './ops-test-fixtures.ts';

const audit = vi.hoisted(() => ({ fail: false }));
vi.mock('../audit/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../audit/service.ts')>();
  return {
    ...real,
    recordAudit: (...args: Parameters<typeof real.recordAudit>) => {
      if (audit.fail && args[1].action === 'idp.remove_external') throw new Error('d1 down');
      return real.recordAudit(...args);
    },
  };
});

installOpsRig();
afterEach(() => {
  audit.fail = false;
  vi.restoreAllMocks();
});

const url = (id: string) =>
  `/api/v1/platform/idp/groups/platform_admin/members/${id}?group=remove_external`;

async function caller() {
  const a = await admin();
  const subject = `sub-${a.user.id}`;
  await run(
    rig.h.env.DB,
    "INSERT INTO auth_identities (provider, subject, user_id, created_at, last_used_at) VALUES ('pocketid', ?, ?, 0, 1)",
    [subject, a.user.id],
  );
  await run(
    rig.h.env.DB,
    "INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at) VALUES (?, ?, 'platform_admin', ?, 0)",
    [f().ids.id(), a.user.id, a.user.id],
  );
  rig.idp.addAccount(subject, { class: 'linked' });
  return a;
}

function unlinked(subject = 'sub-nobody') {
  rig.idp.addAccount(subject, { class: 'linked' });
  rig.idp.accounts.get(subject)?.roles.add('platform_admin');
  return subject;
}

const lines = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.map((c) => String(c[0]));

describe('removing an unlinked admin: logs and audit failure', () => {
  it('logs a refusal as a refusal, never as queued', async () => {
    const c = await caller();
    const subject = unlinked();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    rig.idp.failNext('IDP_REFUSED', 'setProtectedMember');
    const res = await start(url(subject), 'DELETE', c.headers);
    expect(res.status).toBe(403);
    const out = lines(warn).join('\n');
    expect(out).toContain('idp.remove_external_failed');
    expect(out).toContain('IDP_REFUSED');
    expect(out).not.toContain('idp.platform_admin_group_queued');
    expect(out).not.toContain(subject);
  });

  it('answers a stable error and logs when the audit write fails after the removal', async () => {
    const c = await caller();
    const subject = unlinked();
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    audit.fail = true;
    const res = await start(url(subject), 'DELETE', c.headers);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).toContain('IDP_AUDIT_FAILED');
    expect(rig.idp.accounts.get(subject)?.roles.has('platform_admin')).toBe(false);
    const out = lines(err).join('\n');
    expect(out).toContain('idp.remove_external_unaudited');
    expect(out).toContain('IDP_AUDIT_FAILED');
    expect(out).not.toContain(subject);
  });
});
