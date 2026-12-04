import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { recordAudit } from '../audit/service.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { pageStaffBadgeStates, staffBadgeStates } from './badge-onboarding.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import type { StaffPage } from './repo-staff-page.ts';

let b: BadgeKit;
let ids: Record<'ann' | 'bob' | 'cy' | 'dee', string>;

const notMe = (staffId: string, badgeId: string) =>
  recordAudit(jobCtxOf(b.kit), {
    orgId: b.kit.org.id,
    actorType: 'system',
    actorId: null,
    action: 'scan_staff.badge_pin_not_me',
    targetType: 'scan_staff',
    targetId: staffId,
    detail: { badgeId },
  });

beforeEach(async () => {
  b = await badgeKit();
  const made = async (name: string) => {
    const id = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, name, role: 'door' })).id;
    const badgeId = b.kit.fx.ids.id();
    expect((await b.link(id, (await b.pass()).id, { id: badgeId })).ok).toBe(true);
    return { id, badgeId };
  };
  const ann = await made('pagebound Ann');
  const bob = await made('pagebound Bob');
  const cy = await made('pagebound Cy');
  const dee = await made('pagebound Dee');
  await notMe(bob.id, bob.badgeId);
  await notMe(cy.id, cy.badgeId);
  ids = { ann: ann.id, bob: bob.id, cy: cy.id, dee: dee.id };
});

/** The states, with every statement the read prepared and what it bound. */
async function read(page: StaffPage) {
  const seen: { sql: string; params: unknown[] }[] = [];
  const db = new Proxy(b.db, {
    get(target, prop) {
      if (prop !== 'prepare') return Reflect.get(target, prop, target).bind?.(target);
      return (sql: string) => {
        const statement = target.prepare(sql);
        return new Proxy(statement, {
          get(t, p) {
            if (p === 'bind')
              return (...params: unknown[]) => {
                seen.push({ sql, params });
                return t.bind(...params);
              };
            const value = Reflect.get(t, p, t);
            return typeof value === 'function' ? value.bind(t) : value;
          },
        });
      };
    },
  });
  const states = await pageStaffBadgeStates(db, b.kit.org.id, 'live', page, b.kit.clock.now());
  return { states, seen };
}

describe('staff list badge states', () => {
  it('reads only the page: limit + 1 people in the roster order, none past them', async () => {
    const { states, seen } = await read({ q: 'pagebound', limit: 1 });
    expect([...states.keys()].sort()).toEqual([ids.ann, ids.bob].sort());
    expect(states.has(ids.cy)).toBe(false);
    expect(states.has(ids.dee)).toBe(false);
    expect(seen).toHaveLength(2);
    for (const s of seen) {
      expect(s.sql).toContain('WITH pg AS');
      expect(s.sql).toContain('b.staff_id IN (SELECT id FROM pg)');
      // Org, the name search, then limit + 1; no cursor on the first page.
      expect(s.params.slice(0, 3)).toEqual([b.kit.org.id, '%pagebound%', 2]);
    }
  });

  it('starts after the cursor and keeps the per-person result of the per-badge read', async () => {
    const page: StaffPage = {
      q: 'pagebound',
      limit: 5,
      cursor: { disabled: false, name: 'pagebound Bob', id: ids.bob },
    };
    const { states, seen } = await read(page);
    expect([...states.keys()].sort()).toEqual([ids.cy, ids.dee].sort());
    for (const s of seen)
      expect(s.params.slice(0, 8)).toEqual([
        b.kit.org.id,
        '%pagebound%',
        0,
        0,
        'pagebound Bob',
        'pagebound Bob',
        ids.bob,
        6,
      ]);
    const all = Object.values(ids);
    const full = await read({ q: 'pagebound', limit: 10 });
    const each = await staffBadgeStates(b.db, b.kit.org.id, 'live', all, b.kit.clock.now());
    for (const id of all) expect(full.states.get(id)).toBe(each.get(id));
    expect(full.states.get(ids.bob)).toBe('review');
    expect(full.states.get(ids.cy)).toBe('review');
    expect(full.states.get(ids.ann)).toBe('code_expired');
  });

  it('reads one person when the page names a staffId', async () => {
    const { states, seen } = await read({ q: 'pagebound', limit: 5, staffId: ids.cy });
    expect([...states.keys()]).toEqual([ids.cy]);
    for (const s of seen)
      expect(s.params.slice(0, 3)).toEqual([b.kit.org.id, ids.cy, '%pagebound%']);
  });

  it('puts disabled staff after active staff, as the roster does', async () => {
    const zed = await makeScanStaff(b.kit.fx, {
      orgId: b.kit.org.id,
      name: 'pagebound Aaron',
      role: 'door',
    });
    expect((await b.link(zed.id, (await b.pass()).id)).ok).toBe(true);
    await run(b.db, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      b.kit.clock.now(),
      zed.id,
    ]);
    const first = await read({ q: 'pagebound', limit: 1 });
    expect([...first.states.keys()].sort()).toEqual([ids.ann, ids.bob].sort());
    const last = await read({
      q: 'pagebound',
      limit: 5,
      cursor: { disabled: false, name: 'pagebound Dee', id: ids.dee },
    });
    expect([...last.states.keys()]).toEqual([zed.id]);
  });

  it("searches one org's badge audit rows through audit_org_target_action", async () => {
    const { seen } = await read({ q: 'pagebound', limit: 1 });
    const audit = seen.find((s) => s.sql.includes('FROM audit_log')); // sql-shape
    if (!audit) throw new Error('No audit read.');
    const plan = await b.db
      .prepare(`EXPLAIN QUERY PLAN ${audit.sql}`)
      .bind(...audit.params)
      .all<{ detail: string }>();
    expect(plan.results.map((r) => r.detail).join('\n')).toContain('audit_org_target_action');
  });
});
