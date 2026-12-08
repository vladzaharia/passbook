import { describe, expect, it, vi } from 'vitest';
import { guard } from '../../../passkit/print/guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { doorSecrets } from './pdf-spec-secrets.ts';

const manifestOf = vi.fn();
vi.mock('./repo.ts', () => ({ manifestOf: (...a: unknown[]) => manifestOf(...a) }));
vi.mock('../passes/repo-scan-code-seal.ts', () => ({ readScanCodeSeal: async () => null }));
vi.mock('../public/repo.ts', () => ({ passJsonAtVersion: async () => undefined }));

const ctx = { env: { DB: {} } } as unknown as ServiceContext;
const secretsFor = async (memberNo: unknown) => {
  manifestOf.mockResolvedValue({ scan: { lookup: { input: 'memberNo' } } });
  const pass = {
    personalization: { memberNo },
    templateId: 't',
    templateVersion: 1,
    id: 'p',
    orgId: 'o',
    scanCodeDigest: null,
    version: 1,
  };
  return doorSecrets(ctx, pass as unknown as Pass);
};

describe('doorSecrets lookup', () => {
  it.each([
    ['number', 40012345],
    ['digit string', '40012345'],
  ])('a %s lookup blanks a block that holds it', async (_n, value) => {
    const secrets = await secretsFor(value);
    expect(secrets.lookup).toBe('40012345');
    expect(guard('Member 40012345', { lookup: secrets.lookup })).toBeUndefined();
  });

  it('a different number is drawn', async () => {
    const secrets = await secretsFor(40012345);
    expect(guard('Member 40012346', { lookup: secrets.lookup })).toBe('Member 40012346');
    expect(guard('Phone 5540012345', { lookup: secrets.lookup })).toBe('Phone 5540012345');
  });

  it('a short number still matches only as a whole token', async () => {
    const secrets = await secretsFor(1);
    expect(guard('Table 12', { lookup: secrets.lookup })).toBe('Table 12');
    expect(guard('Row 1', { lookup: secrets.lookup })).toBeUndefined();
  });

  it('reads the value as the door does: a non-integer is no lookup, 1e21 is its door text', async () => {
    expect((await secretsFor(12.5)).lookup).toBeUndefined();
    expect((await secretsFor(1e21)).lookup).toBe(String(1e21));
  });

  it('a boolean or empty value is no lookup', async () => {
    expect((await secretsFor(true)).lookup).toBeUndefined();
    expect((await secretsFor('')).lookup).toBeUndefined();
  });
});
