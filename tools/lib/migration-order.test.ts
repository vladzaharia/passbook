import { describe, expect, it } from 'vitest';
import { migrationOrderFailures } from './migration-order.ts';

const base = ['migrations/0001_a.sql', 'migrations/0005_b.sql', 'workers/w/migrations/0002_x.sql'];

describe('migration order', () => {
  it('fails a new file below the base max', () => {
    const out = migrationOrderFailures({
      base,
      current: [...base, 'migrations/0003_c.sql'],
      allowlist: {},
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('migrations/0003_c.sql');
    expect(out[0]).toContain('0005');
    expect(out[0]).toContain('renumber above 0005 or add it to tools/migration-order-allowlist.ts');
  });

  it('passes an allowlisted low file', () => {
    const file = 'migrations/0003_c.sql';
    expect(
      migrationOrderFailures({
        base,
        current: [...base, file],
        allowlist: { [file]: { reason: 'new table only' } },
      }),
    ).toEqual([]);
  });

  it('passes a new file above the max', () => {
    expect(
      migrationOrderFailures({ base, current: [...base, 'migrations/0006_c.sql'], allowlist: {} }),
    ).toEqual([]);
  });

  it('ignores a low file already on the base', () => {
    expect(migrationOrderFailures({ base, current: base, allowlist: {} })).toEqual([]);
  });

  it('compares each worker folder with its own max', () => {
    const out = migrationOrderFailures({
      base,
      current: [...base, 'workers/w/migrations/0001_y.sql', 'workers/w/migrations/0003_z.sql'],
      allowlist: {},
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('0001_y');
  });

  it('checks nothing when the base ref is missing', () => {
    expect(
      migrationOrderFailures({ base: null, current: ['migrations/0001_a.sql'], allowlist: {} }),
    ).toEqual([]);
  });
});
