import { beforeEach, describe, expect, it } from 'vitest';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { insertHost, pickerRows } from './repo-hosts.ts';

let kit: ScanKit;

beforeEach(async () => {
  kit = await setupScanKit();
  for (const [i, displayName] of [
    'Mary-Jane Lee',
    "Pat O'Brien",
    'Jane Doe',
    'Anjane Roe',
    'Sam D’Arcy',
  ].entries())
    await insertHost(kit.env.DB, {
      id: `h${i}`,
      orgId: kit.org.id,
      mode: 'live',
      displayName,
      email: `h${i}@corp.test`,
      notify: false,
      active: true,
      createdAt: 1,
    });
});

const names = async (q: string) =>
  (await pickerRows(kit.env.DB, { orgId: kit.org.id, mode: 'live', q })).map((r) => r.displayName);

describe('host picker word start', () => {
  it('matches after a space, a hyphen and an apostrophe, never mid-word', async () => {
    expect(await names('Jane')).toEqual(['Jane Doe', 'Mary-Jane Lee']);
    expect(await names('Brien')).toEqual(["Pat O'Brien"]);
    expect(await names('Lee')).toEqual(['Mary-Jane Lee']);
    expect(await names('Arcy')).toEqual(['Sam D’Arcy']);
    expect(await names('rcy')).toEqual([]);
  });
});
