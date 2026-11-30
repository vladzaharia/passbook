import { describe, expect, it } from 'vitest';
import type { ScanActor } from './guard.ts';
import { needsOf } from './help-raise-facts.ts';

const actor = (tag: unknown) => ({ settings: { approvals: 'desk' }, tag }) as unknown as ScanActor;

describe('needsOf', () => {
  it('a Desk may answer a plain check-in where the session lets Desks approve', () => {
    expect(needsOf('act', actor(null), { kind: 'check_in' })).toBe('desk');
    expect(needsOf('act', actor({ confirm: 'staff' }), { kind: 'check_in' })).toBe('desk');
  });

  it('a tag that asks for a Manager needs a Manager', () => {
    expect(needsOf('act', actor({ confirm: 'manager' }), { kind: 'check_in' })).toBe('manager');
  });
});
