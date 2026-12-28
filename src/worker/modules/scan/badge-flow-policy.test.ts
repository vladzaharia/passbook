import { beforeAll, describe, expect, it } from 'vitest';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const sources = import.meta.glob('./*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const code = Object.entries(sources).filter(([name]) => !name.includes('.test.'));

async function signedIn() {
  await f.policy('low');
  const p = await f.person();
  const d = await f.device();
  expect((await f.badge(d, p.read)).status).toBe(200);
  return { p, d };
}

describe('the org badge policy and bindings', () => {
  it('shows only the current badge capability and minimums on staffed scanner sessions', async () => {
    const d = await f.device();
    await f.policy('low');
    await f.setting('scan.levels.approve', 'high');
    const read = async () => {
      const response = await f.session(d);
      expect(response.status).toBe(200);
      return response.json();
    };
    expect(await read()).toMatchObject({
      badges: true,
      levels: { signIn: 'low', approve: 'high' },
    });
    const p = await f.person();
    expect((await f.badge(d, p.read)).status).toBe(200);
    await f.policy('medium');
    expect(await read()).toMatchObject({
      badges: true,
      levels: { signIn: 'medium', approve: 'high' },
      staff: { id: p.staffId },
    });
    await f.policy('low', false);
    expect(await read()).not.toHaveProperty('badges', true);
  });
  it('the badge switch ends every binding of the org', async () => {
    const a = await signedIn();
    const b = await signedIn();
    await f.policy('low', false);
    await f.session(a.d);
    await f.session(b.d);
    expect((await f.bound(a.d)).staff_id).toBeNull();
    expect((await f.bound(b.d)).staff_id).toBeNull();
  });

  it('a level change ends none', async () => {
    const a = await signedIn();
    const b = await signedIn();
    await f.policy('high');
    await f.session(a.d);
    await f.session(b.d);
    expect((await f.bound(a.d)).staff_id).toBe(a.p.staffId);
    expect((await f.bound(b.d)).staff_id).toBe(b.p.staffId);
  });
});

describe('source rules', () => {
  it('no badge test or code replaces a settings row (a replace fires the delete and insert triggers)', () => {
    const bad = `INSERT OR REPLACE INTO ${'settings'}`;
    expect(
      Object.entries(sources)
        .filter(([name]) => /badge-flow-|routes-staff-badge/.test(name))
        .filter(([name, text]) => !name.endsWith('badge-flow-policy.test.ts') && text.includes(bad))
        .map(([name]) => name),
    ).toEqual([]);
  });

  it('only repo-device-step.ts stamps staff_step_seen_at in SQL; a grant sets it at a step-up only', () => {
    const sql = code.filter(([, text]) => /staff_step_seen_at\s*=\s*\?/.test(text));
    expect(sql.map(([name]) => name)).toEqual(['./repo-device-step.ts']);
    const keyed = code.filter(([, text]) => /staff_step_seen_at:\s+(?!null|number)\S/.test(text));
    expect(keyed.map(([name]) => name).sort()).toEqual(['./staff-step-up.ts']);
  });
});
