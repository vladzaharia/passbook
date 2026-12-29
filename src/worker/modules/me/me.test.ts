import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  fixtures,
  makeOrg,
  makePass,
  makeSession,
  makeTemplate,
  makeUser,
  withoutTrigger,
} from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { NotFoundError, RateLimitedError } from '../../platform/errors.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { fakeLimiter, harness, type TestHarness } from '../auth/test-support.ts';
import { PLATFORM_IDENTITY_ID } from '../identities/resolver.ts';
import { type MeDeps, refreshMyPass, removeMyPass } from './service-actions.ts';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);

beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

async function setup() {
  const f1 = f();
  const user = await makeUser(f1);
  const session = await makeSession(f1, { userId: user.id });
  const org = await makeOrg(f1, { name: 'Acme' });
  const template = makeTemplate();
  const own = async (holder?: string, mode: 'live' | 'test' = 'live') => {
    const pass = await makePass(f1, {
      orgId: org.id,
      template: template.resolved,
      holderEmail: holder,
      ownerUserId: user.id,
      mode,
    });
    await run(h.env.DB, 'UPDATE passes SET display_title = ? WHERE id = ?', ['My pass', pass.id]);
    return pass;
  };
  return { user, session, org, template, own, f1 };
}

const get = (path: string, headers: Record<string, string>) => h.call(path, { headers });
const send = (method: string, path: string, headers: Record<string, string>, json?: unknown) =>
  h.call(path, { method, headers, json });

describe('passes', () => {
  it('never returns the device authentication token', async () => {
    const { session, own } = await setup();
    const mine = await own();
    // A copy written before 0065, which the guard now refuses.
    await withoutTrigger(h.env.DB, 'pass_versions_no_auth_token_update', () =>
      run(h.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
        JSON.stringify({ description: 'Hi', authenticationToken: 'secret-device-token' }),
        mine.id,
      ]),
    );
    const list = await get('/api/v1/me/passes', session.headers);
    const one = await get(`/api/v1/me/passes/${mine.id}`, session.headers);
    expect(await list.text()).not.toContain('secret-device-token');
    expect(await one.text()).not.toContain('secret-device-token');
  });

  it('returns an empty wallet offer array without approved native providers', async () => {
    const { session, own } = await setup();
    const mine = await own();
    const list = (await (await get('/api/v1/me/passes', session.headers)).json()) as {
      items: { id: string; walletOffers: unknown[] }[];
    };
    const detail = (await (await get(`/api/v1/me/passes/${mine.id}`, session.headers)).json()) as {
      walletOffers: unknown[];
    };
    expect(list.items.find((item) => item.id === mine.id)?.walletOffers).toEqual([]);
    expect(detail.walletOffers).toEqual([]);
  });

  it('redacts barcode payloads from both list and detail when presentation is not allowed', async () => {
    const { session, own, org } = await setup();
    const active = await own();
    const voided = await own();
    const jsonVoided = await own();
    const expired = await own();
    const removed = await own();
    const deleted = await own();
    const quarantined = await own(undefined, 'test');
    const barcode = {
      format: 'PKBarcodeFormatQR',
      message: 'private-code',
      altText: 'private-alt',
    };
    for (const pass of [active, voided, jsonVoided, expired, removed, deleted, quarantined]) {
      const json = {
        description: 'Visible description',
        barcode,
        barcodes: [barcode],
        ...(pass.id === jsonVoided.id ? { voided: true } : {}),
        ...(pass.id === expired.id
          ? { expirationDate: new Date(h.clock.now() - 1000).toISOString() }
          : {}),
      };
      await run(h.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
        JSON.stringify(json),
        pass.id,
      ]);
    }
    await run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [voided.id]);
    await run(h.env.DB, 'UPDATE passes SET removed_at = ? WHERE id = ?', [
      h.clock.now(),
      removed.id,
    ]);
    await run(h.env.DB, 'UPDATE passes SET deleted_at = ? WHERE id = ?', [
      h.clock.now(),
      deleted.id,
    ]);
    await run(h.env.DB, 'UPDATE passes SET test_data_quarantined = 1 WHERE id = ?', [
      quarantined.id,
    ]);
    const list = (await (await get('/api/v1/me/passes', session.headers)).json()) as {
      items: {
        id: string;
        presentationEligible: boolean;
        walletOffers: unknown[];
        passJson: Record<string, unknown>;
      }[];
    };
    expect(list.items.some((item) => item.id === quarantined.id)).toBe(false);
    await expectProblem(
      await get(`/api/v1/me/passes/${quarantined.id}`, session.headers),
      404,
      'PASS_NOT_FOUND',
    );
    expect(list.items.some((item) => item.id === deleted.id)).toBe(false);
    await expectProblem(
      await get(`/api/v1/me/passes/${deleted.id}`, session.headers),
      404,
      'PASS_NOT_FOUND',
    );
    for (const pass of [active, voided, jsonVoided, expired, removed]) {
      const detail = (await (
        await get(`/api/v1/me/passes/${pass.id}`, session.headers)
      ).json()) as {
        presentationEligible: boolean;
        walletOffers: unknown[];
        passJson: Record<string, unknown>;
      };
      const item = list.items.find((candidate) => candidate.id === pass.id);
      const eligible = pass.id === active.id;
      expect(item?.presentationEligible).toBe(eligible);
      expect(detail.presentationEligible).toBe(eligible);
      if (!eligible) {
        expect(item?.walletOffers).toEqual([]);
        expect(detail.walletOffers).toEqual([]);
      }
      expect(detail.passJson.description).toBe('Visible description');
      for (const json of [item?.passJson, detail.passJson]) {
        expect(json?.barcode).toEqual(eligible ? barcode : undefined);
        expect(json?.barcodes).toEqual(eligible ? [barcode] : undefined);
      }
    }
    await run(h.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [org.id]);
    const suspended = (await (
      await get(`/api/v1/me/passes/${active.id}`, session.headers)
    ).json()) as {
      presentationEligible: boolean;
      walletOffers: unknown[];
      passJson: Record<string, unknown>;
    };
    expect(suspended.presentationEligible).toBe(false);
    expect(suspended.walletOffers).toEqual([]);
    expect(suspended.passJson).not.toHaveProperty('barcode');
    expect(suspended.passJson).not.toHaveProperty('barcodes');
    expect(suspended.passJson.description).toBe('Visible description');
  });

  it('lists only my passes with what PassCard needs', async () => {
    const { session, own, f1, org, template, user } = await setup();
    const mine = await own();
    await run(h.env.DB, 'UPDATE pass_versions SET pass_json = ? WHERE pass_id = ?', [
      JSON.stringify({ description: 'Hello', organizationName: 'Acme' }),
      mine.id,
    ]);
    const otherUser = await makeUser(f1);
    await makePass(f1, {
      orgId: org.id,
      template: template.resolved,
      ownerUserId: otherUser.id,
    });
    const res = await get('/api/v1/me/passes', session.headers);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      items: {
        id: string;
        title: string;
        orgName: string;
        passJson: Record<string, unknown>;
        downloadUrl: string;
        assetBaseUrl: string;
        status: string;
      }[];
      nextCursor: string | null;
    };
    expect(body.items.map((p) => p.id)).toEqual([mine.id]);
    expect(body.items[0]).toMatchObject({
      title: 'My pass',
      orgName: 'Acme',
      status: 'active',
      passJson: { description: 'Hello' },
      downloadUrl: `https://passbook.mobile/p/${mine.downloadToken}/pass.pkpass`,
      assetBaseUrl: `https://passbook.mobile/p/${mine.downloadToken}/assets/`,
    });
    expect(user.id).toBeTruthy();
  });

  it('pages the list', async () => {
    const { session, own } = await setup();
    const ids = [(await own()).id, (await own()).id, (await own()).id];
    const p1 = (await (await get('/api/v1/me/passes?limit=2', session.headers)).json()) as {
      items: { id: string }[];
      nextCursor: string | null;
    };
    expect(p1.items).toHaveLength(2);
    const p2 = (await (
      await get(`/api/v1/me/passes?limit=2&cursor=${p1.nextCursor}`, session.headers)
    ).json()) as { items: { id: string }[]; nextCursor: string | null };
    expect(p2.nextCursor).toBeNull();
    expect(new Set([...p1.items, ...p2.items].map((p) => p.id))).toEqual(new Set(ids));
  });

  it('hides passes that are not mine (404, not 403)', async () => {
    const { session, org, template, f1 } = await setup();
    const stranger = await makePass(f1, { orgId: org.id, template: template.resolved });
    for (const [method, path] of [
      ['GET', `/api/v1/me/passes/${stranger.id}`],
      ['POST', `/api/v1/me/passes/${stranger.id}/refresh`],
      ['DELETE', `/api/v1/me/passes/${stranger.id}`],
    ] as const) {
      await expectProblem(await send(method, path, session.headers), 404, 'PASS_NOT_FOUND');
    }
  });

  it('gets one pass and falls back to an empty pass_json', async () => {
    const { session, own } = await setup();
    const mine = await own();
    const body = (await (await get(`/api/v1/me/passes/${mine.id}`, session.headers)).json()) as {
      id: string;
      passJson: object;
    };
    expect(body.id).toBe(mine.id);
    expect(body.passJson).toEqual({});
  });

  it("gives one pass the org's checked support contacts; the list carries none", async () => {
    const { session, org, own } = await setup();
    const mine = await own();
    await run(
      h.env.DB,
      'INSERT INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1), (?, ?, ?, 1)',
      [
        `org:${org.id}`,
        'support.email',
        JSON.stringify('help@acme.test'),
        `org:${org.id}`,
        'support.url',
        JSON.stringify('javascript:alert(1)'),
      ],
    );
    const one = (await (await get(`/api/v1/me/passes/${mine.id}`, session.headers)).json()) as {
      support: unknown;
    };
    expect(one.support).toEqual({ email: 'help@acme.test', url: null });
    const list = (await (await get('/api/v1/me/passes', session.headers)).json()) as {
      items: { support?: unknown }[];
    };
    expect(list.items[0]?.support).toBeUndefined();
  });

  it('requires a session', async () => {
    expect((await h.call('/api/v1/me/passes')).status).toBe(401);
  });

  describe('refresh and remove (seams)', () => {
    const calls: unknown[][] = [];
    const deps: MeDeps = {
      requestRefresh: async (...args) => {
        calls.push(['refresh', args[1], args[2], args[3]]);
        return { requestedAt: 42, coalesced: false, cooldownSeconds: 30 };
      },
      removePassFromUser: async (...args) => {
        calls.push(['remove', args[1], args[2], args[4]]);
        return { transferId: 'transfer-1', state: 'completed' };
      },
    };
    beforeEach(() => {
      calls.length = 0;
    });

    it('refresh calls the passes seam as the user', async () => {
      const { user, org, own, template } = await setup();
      const mine = await own();
      const ctx = createServiceContext(h.env, { clock: h.clock });
      expect(await refreshMyPass(ctx, user.id, 'session', mine.id, deps)).toEqual({
        accepted: true,
        requestedAt: 42,
        cooldownSeconds: 30,
      });
      expect(calls).toEqual([
        [
          'refresh',
          mine.id,
          { type: 'user', id: user.id },
          {
            orgId: org.id,
            mode: 'live',
            version: 1,
            linkGeneration: 1,
            status: 'active',
            identityId: PLATFORM_IDENTITY_ID,
            templateId: template.resolved.id,
            templateVersion: template.resolved.version,
            releaseId: null,
            credentialGeneration: 1,
            lifecycleGeneration: 0,
            connectionId: null,
            externalRef: null,
            ownerUserId: user.id,
          },
        ],
      ]);
    });

    it('refresh refuses voided passes and over-limit callers', async () => {
      const { user, own } = await setup();
      const mine = await own();
      const ctx = createServiceContext(h.env, { clock: h.clock });
      await run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [mine.id]);
      await expect(refreshMyPass(ctx, user.id, 'session', mine.id, deps)).rejects.toMatchObject({
        status: 409,
      });
      await run(h.env.DB, "UPDATE passes SET status = 'active' WHERE id = ?", [mine.id]);
      const limited = createServiceContext(
        { ...h.env, RL_REFRESH: fakeLimiter(3) as unknown as RateLimit },
        { clock: h.clock },
      );
      for (let i = 0; i < 3; i++) await refreshMyPass(limited, user.id, 'session', mine.id, deps);
      await expect(
        refreshMyPass(limited, user.id, 'session', mine.id, deps),
      ).rejects.toBeInstanceOf(RateLimitedError);
      expect(calls).toHaveLength(3);
    });

    it('refresh limit is per pass', async () => {
      const { user, own } = await setup();
      const a = await own();
      const b = await own();
      const limited = createServiceContext(
        { ...h.env, RL_REFRESH: fakeLimiter(1) as unknown as RateLimit },
        { clock: h.clock },
      );
      await refreshMyPass(limited, user.id, 'session', a.id, deps);
      await refreshMyPass(limited, user.id, 'session', b.id, deps);
      await expect(refreshMyPass(limited, user.id, 'session', a.id, deps)).rejects.toBeInstanceOf(
        RateLimitedError,
      );
    });

    it('remove returns the holders seam outcome', async () => {
      const { user, org, own } = await setup();
      const mine = await own();
      const stored = await first<{ revision: number; owner_generation: number }>(
        h.env.DB,
        'SELECT revision, owner_generation FROM passes WHERE id = ?',
        [mine.id],
      );
      if (!stored) throw new Error('Missing pass fixture');
      const ctx = createServiceContext(h.env, { clock: h.clock });
      expect(await removeMyPass(ctx, user.id, 'session', mine.id, deps)).toEqual({
        transferId: 'transfer-1',
        state: 'completed',
        operationId: expect.any(String),
      });
      expect(calls).toEqual([
        [
          'remove',
          mine.id,
          user.id,
          {
            orgId: org.id,
            mode: 'live',
            holderEmail: null,
            ownerUserId: user.id,
            version: 1,
            revision: stored.revision,
            ownerGeneration: stored.owner_generation,
            rowVersion: expect.any(Number),
            lifecycleGeneration: 0,
            credentialGeneration: 1,
            releaseId: null,
            downloadToken: expect.stringMatching(/^h1:/),
            linkGeneration: 1,
          },
        ],
      ]);
    });

    it('both refuse a pass the user does not own', async () => {
      const { user, org, template, f1 } = await setup();
      const stranger = await makePass(f1, { orgId: org.id, template: template.resolved });
      const ctx = createServiceContext(h.env, { clock: h.clock });
      await expect(
        refreshMyPass(ctx, user.id, 'session', stranger.id, deps),
      ).rejects.toBeInstanceOf(NotFoundError);
      await expect(removeMyPass(ctx, user.id, 'session', stranger.id, deps)).rejects.toBeInstanceOf(
        NotFoundError,
      );
      expect(calls).toHaveLength(0);
    });
  });
});

describe('emails', () => {
  it('lists emails with the primary flagged', async () => {
    const { user, session } = await setup();
    const body = (await (await get('/api/v1/me/emails', session.headers)).json()) as {
      items: { email: string; primary: boolean; verifiedVia: string }[];
    };
    expect(body.items).toEqual([
      expect.objectContaining({ email: user.primaryEmail, primary: true, verifiedVia: 'admin' }),
    ]);
  });

  it('removes a secondary email but not the primary', async () => {
    const { user, session } = await setup();
    const extra = `extra-${Math.random().toString(36).slice(2)}@example.test`;
    await run(
      h.env.DB,
      "INSERT INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'magic_link', 0)",
      [extra, user.id],
    );
    const del = (email: string) =>
      send('DELETE', `/api/v1/me/emails/${encodeURIComponent(email)}`, session.headers);
    await expectProblem(await del(user.primaryEmail), 409, 'PRIMARY_EMAIL');
    const ok = await del(extra);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { items: unknown[] }).items).toHaveLength(1);
    await expectProblem(await del(extra), 404, 'EMAIL_NOT_FOUND');
    expect((await del('not-an-email')).status).toBe(422);
  });

  it('never removes the last email, even when the primary is not one of the verified ones', async () => {
    const { user, session } = await setup();
    const del = (email: string) =>
      send('DELETE', `/api/v1/me/emails/${encodeURIComponent(email)}`, session.headers);
    const extra = `solo-${Math.random().toString(36).slice(2)}@example.test`;
    await run(h.env.DB, 'DELETE FROM user_emails WHERE user_id = ?', [user.id]);
    await run(
      h.env.DB,
      "INSERT INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'magic_link', 0)",
      [extra, user.id],
    );
    await expectProblem(await del(extra), 409, 'LAST_EMAIL');
  });

  it('caps verification mails per user per day', async () => {
    const { session } = await setup();
    const add = (n: number) =>
      send('POST', '/api/v1/me/emails', session.headers, {
        email: `cap${n}-${Date.now()}@example.test`,
      });
    for (let i = 0; i < 10; i++) expect((await add(i)).status).toBe(202);
    const over = await add(10);
    expect(over.status).toBe(429);
    expect(
      h.mail.filter((m) => m.subject !== 'Your PassBook email addresses changed'),
    ).toHaveLength(10);
  });

  it('cannot remove an address belonging to someone else', async () => {
    const { session } = await setup();
    const other = await makeUser(f());
    const res = await send(
      'DELETE',
      `/api/v1/me/emails/${encodeURIComponent(other.primaryEmail)}`,
      session.headers,
    );
    await expectProblem(res, 404, 'EMAIL_NOT_FOUND');
    expect(
      await first(h.env.DB, 'SELECT 1 FROM user_emails WHERE email = ?', [other.primaryEmail]),
    ).not.toBeNull();
  });
});

describe('sessions', () => {
  it('lists live sessions and marks the current one', async () => {
    const { user, session } = await setup();
    await makeSession(f(), { userId: user.id });
    const body = (await (await get('/api/v1/me/sessions', session.headers)).json()) as {
      items: { id: string; current: boolean }[];
    };
    expect(body.items).toHaveLength(2);
    expect(body.items.filter((s) => s.current)).toHaveLength(1);
  });

  it('revokes another session, not someone elses', async () => {
    const { user, session } = await setup();
    const second = await makeSession(f(), { userId: user.id });
    const stranger = await makeSession(f(), { userId: (await makeUser(f())).id });
    const list = (await (await get('/api/v1/me/sessions', session.headers)).json()) as {
      items: { id: string; current: boolean }[];
    };
    const other = list.items.find((s) => !s.current)?.id ?? '';
    expect((await send('DELETE', `/api/v1/me/sessions/${other}`, session.headers)).status).toBe(
      200,
    );
    const store = createSessionStore(h.env, h.clock);
    expect(await store.resolve(second.cookieValue)).toBeNull();
    expect(await store.resolve(session.cookieValue)).not.toBeNull();
    const strangerHash = (
      await first<{ id_hash: string }>(h.env.DB, 'SELECT id_hash FROM sessions WHERE user_id = ?', [
        stranger.userId,
      ])
    )?.id_hash;
    expect(
      (await send('DELETE', `/api/v1/me/sessions/${strangerHash}`, session.headers)).status,
    ).toBe(404);
    expect(await store.resolve(stranger.cookieValue)).not.toBeNull();
  });

  it('signs out everywhere', async () => {
    const { user, session } = await setup();
    const second = await makeSession(f(), { userId: user.id });
    const res = await send('POST', '/api/v1/me/sessions/revoke-all', session.headers);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('__Host-wallet_sid=;');
    const store = createSessionStore(h.env, h.clock);
    expect(await store.resolve(session.cookieValue)).toBeNull();
    expect(await store.resolve(second.cookieValue)).toBeNull();
  });
});

describe('bundle', () => {
  const entries = (bytes: Uint8Array) => {
    const names: string[] = [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i + 30 < bytes.length; i++) {
      if (view.getUint32(i, true) !== 0x04034b50) continue;
      const nameLen = view.getUint16(i + 26, true);
      names.push(new TextDecoder().decode(bytes.subarray(i + 30, i + 30 + nameLen)));
    }
    return names;
  };

  it('bundles my active passes, ten per part', async () => {
    const { session, own, user, f1, org, template } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) ids.push((await own()).id);
    const voided = await own();
    await run(h.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [voided.id]);
    const stranger = await makePass(f1, { orgId: org.id, template: template.resolved });
    expect(stranger.id).toBeTruthy();
    expect(user.id).toBeTruthy();

    const first1 = await get('/api/v1/me/passes.pkpasses', session.headers);
    expect(first1.status).toBe(200);
    expect(first1.headers.get('content-type')).toBe('application/vnd.apple.pkpasses');
    expect(first1.headers.get('x-bundle-parts')).toBe('2');
    const names1 = entries(new Uint8Array(await first1.arrayBuffer()));
    expect(names1).toHaveLength(10);
    expect(
      await first(h.env.DB, 'SELECT 1 FROM pass_personalization_windows WHERE pass_id = ?', [
        (names1[0] ?? '').replace(/\.pkpass$/, ''),
      ]),
    ).not.toBeNull();
    const second = await get('/api/v1/me/passes.pkpasses?part=2', session.headers);
    const names2 = entries(new Uint8Array(await second.arrayBuffer()));
    expect(names2).toHaveLength(2);
    expect([...names1, ...names2].sort()).toEqual(ids.map((id) => `${id}.pkpass`).sort());
    await expectProblem(
      await get('/api/v1/me/passes.pkpasses?part=3', session.headers),
      404,
      'BUNDLE_EMPTY',
    );
  });

  it('is 404 without passes and requires a session', async () => {
    const { session } = await setup();
    await expectProblem(
      await get('/api/v1/me/passes.pkpasses', session.headers),
      404,
      'BUNDLE_EMPTY',
    );
    expect((await h.call('/api/v1/me/passes.pkpasses')).status).toBe(401);
  });
});
