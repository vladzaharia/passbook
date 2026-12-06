import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { revealToken } from '../../platform/capability-token.ts';
import { first, run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { HANDOFF_TTL_MS, issueHandoff } from './handoff.ts';
import {
  type HandoffKit,
  handoffRow,
  issued,
  ORIGIN,
  openLink,
  sendScan,
  setHandoff,
  setupHandoffKit,
  viewLink,
} from './handoff-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

vi.mock('../../platform/capability-token.ts', async (orig) => {
  const m = await orig<typeof import('../../platform/capability-token.ts')>();
  return { ...m, revealToken: vi.fn(m.revealToken) };
});

let h: HandoffKit;
beforeEach(async () => {
  h = await setupHandoffKit();
});

describe('issue', () => {
  it('stores only the hash and lives ten minutes', async () => {
    const { handoff } = await issued(h);
    const row = await handoffRow(h.kit.env.DB, handoff.id);
    expect(row?.token_hash).toBe(await sha256Hex(handoff.token));
    expect(JSON.stringify(row)).not.toContain(handoff.token);
    expect(row?.expires_at).toBe(h.kit.clock.now() + HANDOFF_TTL_MS);
    expect(handoff.url.endsWith(`/h/${handoff.token}`)).toBe(true);
  });

  it("revokes the scanner's other open handoffs, for any pass", async () => {
    const { kiosk, handoff } = await issued(h);
    const second = await h.kit.scanPass(h.templateId, {}, { holderEmail: 'bo@example.com' });
    const next = await issueHandoff(h.kit.ctx, {
      orgId: h.kit.org.id,
      mode: 'live',
      passId: second.id,
      scannerId: kiosk.id,
    });
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.revoked_at).not.toBeNull();
    expect((await openLink(h, handoff.token)).status).toBe(404);
    expect((await openLink(h, next.token)).status).toBe(303);
  });

  it('keeps one open handoff per pass', async () => {
    const { kiosk, pass, handoff } = await issued(h);
    const next = await issueHandoff(h.kit.ctx, {
      orgId: h.kit.org.id,
      mode: 'live',
      passId: pass.id,
      scannerId: kiosk.id,
    });
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.revoked_at).not.toBeNull();
    expect((await handoffRow(h.kit.env.DB, next.id))?.revoked_at).toBeNull();
    expect((await openLink(h, handoff.token)).status).toBe(404);
    expect((await openLink(h, next.token)).status).toBe(303);
  });
});

describe('revoke', () => {
  it('revokes its own handoff, again without error, and the link then refuses', async () => {
    const { kiosk, handoff } = await issued(h);
    const path = `/kiosk/handoff/${handoff.id}/revoke`;
    expect((await sendScan(h, 'POST', path, kiosk.headers)).status).toBe(204);
    expect((await sendScan(h, 'POST', path, kiosk.headers)).status).toBe(204);
    expect((await openLink(h, handoff.token)).status).toBe(404);
  });

  it('is 404 for another kiosk of the org, and leaves the link working', async () => {
    const { handoff } = await issued(h);
    const other = await pairKiosk(h.kit, h.templateId);
    const res = await sendScan(h, 'POST', `/kiosk/handoff/${handoff.id}/revoke`, other.headers);
    expect(res.status).toBe(404);
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.revoked_at).toBeNull();
  });

  it('answers while the kiosk is paused', async () => {
    const { kiosk, handoff } = await issued(h);
    await run(h.kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      h.kit.clock.now(),
      kiosk.id,
    ]);
    const res = await sendScan(h, 'POST', `/kiosk/handoff/${handoff.id}/revoke`, kiosk.headers);
    expect(res.status).toBe(204);
  });
});

describe('/h/{token}', () => {
  it('shows a self-posting page on GET and consumes nothing', async () => {
    const { handoff } = await issued(h);
    const res = await viewLink(h, handoff.token);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain(`action="/h/${handoff.token}"`);
    expect(html).toMatch(/<script nonce="[^"]+">document\.forms\[0\]\.submit\(\)<\/script>/);
    expect(res.headers.get('referrer-policy')).toBe('strict-origin');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.opened_at).toBeNull();
    expect((await openLink(h, handoff.token)).status).toBe(303);
  });

  it('refuses HEAD without a lookup, and leaves the link working', async () => {
    const { handoff } = await issued(h);
    const res = await viewLink(h, handoff.token, 'HEAD');
    expect(res.status).toBe(405);
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.opened_at).toBeNull();
    expect((await openLink(h, handoff.token)).status).toBe(303);
  });

  it('refuses a cross-site POST', async () => {
    const { handoff } = await issued(h);
    const res = await h.app.request(
      `${ORIGIN}/h/${handoff.token}`,
      { method: 'POST', headers: { origin: 'https://evil.example' } },
      h.kit.env,
    );
    expect(res.status).toBe(403);
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.opened_at).toBeNull();
  });

  it('does not burn the link when the pass token cannot be revealed', async () => {
    const { handoff } = await issued(h);
    vi.mocked(revealToken).mockRejectedValueOnce(new Error('sealed'));
    expect((await openLink(h, handoff.token)).status).toBe(404);
    expect((await handoffRow(h.kit.env.DB, handoff.id))?.opened_at).toBeNull();
    expect((await openLink(h, handoff.token)).status).toBe(303);
  });

  it('refuses a removed pass and a pass with a pending transfer', async () => {
    const removed = await issued(h);
    await run(h.kit.env.DB, 'UPDATE passes SET removed_at = ? WHERE id = ?', [
      h.kit.clock.now(),
      removed.pass.id,
    ]);
    expect((await openLink(h, removed.handoff.token)).status).toBe(404);
    const moving = await issued(h);
    await run(
      h.kit.env.DB,
      `INSERT INTO pass_credential_transfers (id, pass_id, org_id, mode, state, source_generation, source_version,
         source_revision, source_row_version, source_lifecycle_generation, source_link_generation, target_holder_email,
         requested_by_type, requested_at)
       SELECT 't1', id, org_id, 'live', 'pending', credential_generation, 1, 0, row_version, lifecycle_generation,
         link_generation + 1, 'anna@example.com', 'system', 1 FROM passes WHERE id = ?`,
      [moving.pass.id],
    );
    expect((await openLink(h, moving.handoff.token)).status).toBe(404);
    expect((await handoffRow(h.kit.env.DB, moving.handoff.id))?.opened_at).toBeNull();
  });

  it('redirects once to the pass page, no-store', async () => {
    const { pass, handoff } = await issued(h);
    const res = await openLink(h, handoff.token);
    expect(res.status).toBe(303);
    const plain = await revealToken(h.kit.env, 'pass', pass.id, pass.orgId, pass.downloadToken);
    expect(res.headers.get('location')).toBe(`/p/${plain}`);
    expect(res.headers.get('referrer-policy')).toBe('strict-origin');
    expect(res.headers.get('cache-control')).toContain('no-store');
    const again = await openLink(h, handoff.token);
    expect(again.status).toBe(404);
  });

  it('gives two concurrent opens one redirect', async () => {
    const { handoff } = await issued(h);
    const results = await Promise.all([openLink(h, handoff.token), openLink(h, handoff.token)]);
    expect(results.map((r) => r.status).sort()).toEqual([303, 404]);
  });

  it('refuses every cause with one identical page', async () => {
    const bodies = new Map<string, { status: number; body: string }>();
    const take = async (name: string, token: string) => {
      const res = await openLink(h, token);
      bodies.set(name, {
        status: res.status,
        body: (await res.text())
          .replace(/nonce="[^"]*"/g, '')
          .replace(/(Support code<\/span> <b dir="ltr">)[^<]*/, '$1'),
      });
    };
    await take('unknown', 'x'.repeat(43));
    await take('short', 'abc');

    const used = await issued(h);
    await openLink(h, used.handoff.token);
    await take('used', used.handoff.token);

    const revoked = await issued(h);
    await setHandoff(h.kit.env.DB, revoked.handoff.id, 'revoked_at = ?', [h.kit.clock.now()]);
    await take('revoked', revoked.handoff.token);

    const expired = await issued(h);
    await setHandoff(h.kit.env.DB, expired.handoff.id, 'expires_at = ?', [h.kit.clock.now() - 1]);
    await take('expired', expired.handoff.token);

    const voided = await issued(h);
    await run(h.kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [voided.pass.id]);
    await take('voided', voided.handoff.token);

    const inactive = await issued(h);
    await run(h.kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [h.kit.org.id]);
    await take('inactive org', inactive.handoff.token);

    const [ref, ...rest] = [...bodies.values()];
    expect(ref?.status).toBe(404);
    for (const r of rest) expect(r).toEqual(ref);
    // A refused open does not burn the link.
    expect((await handoffRow(h.kit.env.DB, voided.handoff.id))?.opened_at).toBeNull();
  });

  it('never logs the token or the URL', async () => {
    const seen: string[] = [];
    const sink = (l: unknown) => void seen.push(String(l));
    const spies = (['log', 'info', 'warn', 'error'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(sink),
    );
    const { handoff, pass } = await issued(h);
    await openLink(h, handoff.token);
    await openLink(h, handoff.token);
    for (const s of spies) s.mockRestore();
    expect(seen.some((l) => l.includes('kiosk.handoff.opened'))).toBe(true);
    const plain = await revealToken(h.kit.env, 'pass', pass.id, pass.orgId, pass.downloadToken);
    for (const line of seen) {
      expect(line).not.toContain(handoff.token);
      expect(line).not.toContain(plain);
    }
  });
});

describe('table triggers', () => {
  const insert = (over: Record<string, string>) =>
    run(
      h.kit.env.DB,
      `INSERT INTO scan_kiosk_handoffs (id, token_hash, org_id, mode, pass_id, scanner_id, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 2)`,
      [
        over.id ?? 'hx',
        over.hash ?? 'hash-x',
        over.org ?? h.kit.org.id,
        over.mode ?? 'live',
        over.pass ?? '',
        over.scanner ?? '',
      ],
    );

  it('refuses a cross-org pass, a non-kiosk scanner and a mode mismatch', async () => {
    const kiosk = await pairKiosk(h.kit, h.templateId);
    const staff = await h.kit.scanner({ deviceRole: 'scan', templateIds: [h.templateId] });
    const pass = await h.kit.scanPass(h.templateId, {}, { holderEmail: 'a@example.com' });
    const other = await makeOrg(h.kit.fx, { name: 'Other' });
    await expect(insert({ pass: pass.id, scanner: kiosk.id, org: other.id })).rejects.toThrow(
      /kiosk_handoff_tenant/,
    );
    await expect(insert({ pass: pass.id, scanner: staff.id })).rejects.toThrow(
      /kiosk_handoff_tenant/,
    );
    await expect(insert({ pass: pass.id, scanner: kiosk.id, mode: 'test' })).rejects.toThrow();
    await insert({ pass: pass.id, scanner: kiosk.id });
    expect(
      await first(h.kit.env.DB, 'SELECT 1 FROM scan_kiosk_handoffs WHERE id = ?', ['hx']),
    ).not.toBeNull();
  });

  it('refuses Live data in a developer org', async () => {
    const dev = await makeOrg(h.kit.fx, { kind: 'developer', name: 'Dev' });
    await run(h.kit.env.DB, 'PRAGMA foreign_keys = OFF');
    await expect(insert({ org: dev.id, pass: 'p', scanner: 's' })).rejects.toThrow();
  });
});
