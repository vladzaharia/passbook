import { describe, expect, it, vi } from 'vitest';
import { guard } from '../../../passkit/print/guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { Pass } from '../passes/repo-map.ts';
import { credentialText, doorSecrets } from './pdf-spec-secrets.ts';

const manifestOf = vi.fn();
vi.mock('./repo.ts', () => ({ manifestOf: (...a: unknown[]) => manifestOf(...a) }));
vi.mock('../public/repo.ts', () => ({ passJsonAtVersion: async () => undefined }));

const ctx = { env: { DB: {} } } as unknown as ServiceContext;
const secretsFor = async (memberNo: unknown) => {
  manifestOf.mockResolvedValue({ scan: { lookup: { input: 'memberNo' } } });
  const pass = {
    personalization: { memberNo },
    templateId: 't',
    templateVersion: 1,
    id: 'p',
    version: 1,
  };
  return doorSecrets(ctx, pass as unknown as Pass);
};

describe('credentialText', () => {
  it.each([
    ['text', ' 40012345 ', '40012345'],
    ['number', 40012345, '40012345'],
    ['large number', 4001234500000000, '4001234500000000'],
    ['decimal', 12.5, '12.5'],
    ['empty', '  ', undefined],
    ['boolean', true, undefined],
    ['not finite', Number.NaN, undefined],
    ['null', null, undefined],
  ])('%s', (_n, value, text) => expect(credentialText(value)).toBe(text));
});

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

  it('a boolean or empty value is no lookup', async () => {
    expect((await secretsFor(true)).lookup).toBeUndefined();
    expect((await secretsFor('')).lookup).toBeUndefined();
  });
});
