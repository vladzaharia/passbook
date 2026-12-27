import { expect, it } from 'vitest';
import type { PassIssuanceExecution } from '../src/worker/modules/passes/create-types.ts';
import { allowsProfileIssuance } from '../src/worker/modules/passes/profile-policies.ts';

it('permits free join and direct human issuance while refusing unknown automated sources only for required checks', () => {
  const execution = (kind: string, authority?: string) =>
    ({ kind, authority: { kind: authority } }) as PassIssuanceExecution;
  for (const kind of ['system', 'connection', 'deferred', 'kiosk']) {
    expect(allowsProfileIssuance([{ required: false }], execution(kind))).toBe(true);
    expect(allowsProfileIssuance([{ required: true }], execution(kind))).toBe(false);
  }
  expect(allowsProfileIssuance([{ required: true }], execution('tenant', 'api_key'))).toBe(false);
  expect(allowsProfileIssuance([{ required: true }], execution('tenant', 'session'))).toBe(true);
  expect(allowsProfileIssuance([{ required: true }], execution('join'))).toBe(true);
  expect(allowsProfileIssuance([], execution('system'))).toBe(true);
});
