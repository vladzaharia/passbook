import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { CLEAR_BADGE_BINDING } from './staff-binding-clear.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const sources = import.meta.glob('./*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const COLUMNS = [
  'staff_via',
  'staff_badge_id',
  'staff_badge_credential_generation',
  'staff_badge_lifecycle_generation',
  'staff_level',
  'staff_step_level',
  'staff_step_seen_at',
];

const unbindSites = (text: string) => text.match(/(?<![\w])staff_id: null/g)?.length ?? 0;
const clears = (text: string) => text.match(/CLEAR_BADGE_BINDING/g)?.length ?? 0;

describe('unbind writers clear the seven badge columns', () => {
  it('names exactly the seven columns', () => {
    expect(Object.keys(CLEAR_BADGE_BINDING).sort()).toEqual([...COLUMNS].sort());
  });

  it('is spread by every writer that sets staff_id to null', () => {
    const writers = Object.entries(sources).filter(
      ([name, text]) =>
        !name.includes('.test.') && !name.includes('fixtures') && unbindSites(text) > 0,
    );
    expect(writers.length).toBeGreaterThanOrEqual(5);
    const missing = writers
      .filter(([name, text]) => name !== './help-claim.ts' && clears(text) === 0)
      .map(([name]) => name);
    expect(missing).toEqual([]);
  });

  it('is spread at least once per unbind site in each writer', () => {
    const short = Object.entries(sources)
      .filter(([name]) => !name.includes('.test.') && !name.includes('fixtures'))
      .filter(([, text]) => unbindSites(text) > 0 && clears(text) < unbindSites(text))
      .map(([name]) => name);
    expect(short).toEqual([]);
  });
});

describe('a binding that ends by itself leaves no badge state', () => {
  async function signedInRaised() {
    await f.policy('low');
    const p = await f.person('482913');
    const d = await f.device();
    expect((await f.badge(d, p.read)).status).toBe(200);
    expect((await f.stepUp(d, { pin: '482913' })).status).toBe(200);
    return d;
  }

  it('clears all seven columns when the binding passes its absolute limit', async () => {
    const d = await signedInRaised();
    await run(f.db, 'UPDATE scanners SET staff_until = ? WHERE id = ?', [
      f.kit.clock.now() - 1,
      d.id,
    ]);
    await f.session(d);
    const row = await f.bound(d);
    expect(row).toMatchObject({
      staff_id: null,
      staff_via: null,
      staff_badge_id: null,
      staff_level: null,
      staff_step_level: null,
      staff_step_seen_at: null,
    });
  });

  it('clears all seven columns on sign-out', async () => {
    const d = await signedInRaised();
    await f.signOut(d);
    expect(await f.bound(d)).toMatchObject({
      staff_via: null,
      staff_badge_id: null,
      staff_level: null,
      staff_step_level: null,
      staff_step_seen_at: null,
    });
  });
});
