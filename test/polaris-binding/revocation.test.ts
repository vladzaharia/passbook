import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { exactHit } from '../../workers/polaris-binding/src/group-find.ts';
import type { Req } from '../../workers/polaris-binding/src/pocket-http.ts';
import { routes } from '../../workers/polaris-binding/src/routes.ts';
import { ctx, NOW, resetLedger, rows, setup } from './harness.ts';

beforeEach(resetLedger);

const marked = async () =>
  (
    await env.DB.prepare(
      'SELECT subject FROM idp_subjects WHERE disabled_by_binding_at IS NOT NULL ORDER BY subject',
    ).all<{ subject: string }>()
  ).results.map((r) => r.subject);

describe('snapshot of a large directory', () => {
  it('clears stale marks for more than 100 members, duplicates included', async () => {
    const { api, pocket } = setup();
    const ids = Array.from({ length: 130 }, (_, i) => `u${String(i).padStart(3, '0')}`);
    for (const id of ids) {
      // Every member sits in two role groups, so the enabled list holds 260 entries.
      pocket.addUser(id, { groups: ['g-dev', 'g-console'] });
      await env.DB.prepare(
        "INSERT INTO idp_subjects (subject, class, created_at, disabled_by_binding_at) VALUES (?, 'created', ?, ?)",
      )
        .bind(id, NOW, NOW)
        .run();
    }
    expect(await marked()).toHaveLength(130);
    const snap = await api.snapshot(ctx());
    expect(snap.roles.developer?.members).toHaveLength(130);
    expect(await marked()).toEqual([]);
  });

  it('keeps the mark of a member who is still disabled', async () => {
    const { api, pocket } = setup();
    pocket.addUser('off', { groups: ['g-dev'], disabled: true });
    pocket.addUser('on', { groups: ['g-dev'] });
    for (const id of ['off', 'on'])
      await env.DB.prepare(
        "INSERT INTO idp_subjects (subject, class, created_at, disabled_by_binding_at) VALUES (?, 'created', ?, ?)",
      )
        .bind(id, NOW, NOW)
        .run();
    await api.snapshot(ctx());
    expect(await marked()).toEqual(['off']);
  });
});

describe('a failed snapshot is loud', () => {
  it('shows in health until a snapshot succeeds', async () => {
    const { api, pocket, clock } = setup();
    pocket.s.failWith = { match: /user-groups\/g-admins/, status: 500 };
    await expect(api.snapshot(ctx())).rejects.toThrow(/^IDP_UPSTREAM/);
    expect((await api.health()).warnings).toContain('snapshot_failed');
    pocket.s.failWith = undefined;
    clock.now += 61_000;
    await api.snapshot(ctx({ ref: 'run-2' }));
    expect((await api.health()).warnings).not.toContain('snapshot_failed');
  });
});

describe('exactHit', () => {
  const r = routes('v2');
  const page = (prefix: string, n: number) => ({
    data: Array.from({ length: n }, (_, i) => ({ id: `g-${prefix}${i}`, name: `${prefix}${i}` })),
  });
  const pager =
    (hitPage: number | null, pages: number): Req =>
    async (_m, path) => {
      const n = Number(/pagination\[page\]=(\d+)/.exec(path)?.[1] ?? 1);
      const body = page(`p${n}x`, n === pages ? 40 : 100);
      if (n === hitPage) body.data[5] = { id: 'g-want', name: 'wanted' };
      return { status: 200, body, requestId: null } as never;
    };

  it('finds a group beyond the third page', async () => {
    expect(await exactHit(r, pager(5, 6), 'wanted')).toBe('g-want');
  });

  it('treats a short last page without a hit as absent', async () => {
    expect(await exactHit(r, pager(null, 4), 'wanted')).toBeNull();
  });

  it('refuses when the search is still full at the last page', async () => {
    await expect(exactHit(r, pager(null, 99), 'wanted')).rejects.toThrow(/^IDP_UPSTREAM/);
  });
});

describe('adopted groups past the listed pages', () => {
  const full = (_: string, path: string) =>
    /user-groups(\?|$)/.test(path)
      ? {
          data: Array.from({ length: 100 }, (_x, i) => ({
            id: `f${i}`.padEnd(4, '0'),
            name: `filler_${i}`,
            createdAt: new Date(NOW).toISOString(),
          })),
        }
      : undefined;

  it('records it through a by-id read when the list does not show it', async () => {
    const { api, pocket, clock } = setup('v2', {
      ADOPT_GROUPS: JSON.stringify({ crew_x: 'g-other' }),
    });
    pocket.s.override = full;
    pocket.addUser('u1', { groups: [] });
    await api.health();
    expect(await rows('idp_groups')).toMatchObject([{ key: 'crew_x', name: 'staff' }]);
    pocket.s.override = undefined;
    clock.now += 11 * 60_000;
    expect((await api.health()).blocked).toEqual([]);
  });

  it('refuses it and logs when it cannot be found at all', async () => {
    const { api, pocket } = setup('v2', { ADOPT_GROUPS: JSON.stringify({ crew_x: 'g-other' }) });
    pocket.s.missing.add('g-other');
    const h = await api.health();
    expect(h.blocked).toContain('g:crew_x');
    expect(await rows('idp_groups')).toEqual([]);
  });
});

describe('SCIM lookups have their own budget', () => {
  it('does not spend the drain lookup bucket', async () => {
    const { api, pocket } = setup();
    pocket.addUser('u1', { groups: ['g-dev'] });
    await api.lookup('u1', { source: 'scim' });
    await api.lookup('u1');
    const h = await api.health();
    expect(h.budget.lookup_scim?.day).toBe(1);
    expect(h.budget.lookup?.day).toBe(1);
  });
});
