import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createServiceContext } from '../../platform/service-context.ts';
import { type RelayHarness, relayHarness } from './program-relay-test-fixtures.ts';
import { checkKeyJob } from './tag-keying-create.ts';
import { keyingDevice } from './tag-keying-test-fixtures.ts';

vi.mock('./ntag424/originality.ts', () => import('./program-originality-test-fixtures.ts'));
// Every device counts as connected: the refusals under test come after the online check.
vi.mock('../scan/live.ts', async (orig) => ({
  ...(await orig<typeof import('../scan/live.ts')>()),
  scanHub: () => ({ connected: async (ids: string[]) => ids }),
}));

let h: RelayHarness;
beforeAll(async () => {
  h = await relayHarness({ pageKeying: true });
});

const codeOf = async (r: Response) => ((await r.json()) as { code?: string }).code;

describe('creating a key job, the refusals', () => {
  const create = (headers: Record<string, string>, scannerId: string) =>
    h.call(headers, `/tag-jobs?orgId=${h.f.kit.org.id}`, {
      deviceId: scannerId,
      kind: 'key',
      count: 1,
      keysetId: h.f.keyset.id,
      lock: 'none',
    });

  it('answers TAG_KEY_LIVE_ONLY in test mode', async () => {
    const a = { mode: 'test', orgId: h.f.kit.org.id } as unknown as Parameters<
      typeof checkKeyJob
    >[1];
    const input = { deviceId: 'x', kind: 'key', count: 1, lock: 'none' } as Parameters<
      typeof checkKeyJob
    >[3];
    const ctx = createServiceContext(h.f.kit.env);
    await expect(
      checkKeyJob(ctx, a, { limited: false, reaches: async () => true }, input),
    ).rejects.toMatchObject({ code: 'TAG_KEY_LIVE_ONLY', status: 409 });
  });

  it('answers TAG_DEVICE_CANNOT_KEY for a device report without keying', async () => {
    const d = await keyingDevice(h, {
      sources: [
        {
          source: 'builtin',
          transport: 'nfc',
          tiers: ['secure'],
          lockable: false,
          program: true,
          holdVerified: true,
        },
      ],
    });
    const r = await create((await h.key(['nfc:keys'], {}, null)).headers, d.scanner.id);
    expect(r.status).toBe(409);
    expect(await codeOf(r)).toBe('TAG_DEVICE_CANNOT_KEY');
  });

  it('answers TAG_DEVICE_CANNOT_KEY while the kill switch is off', async () => {
    const d = await keyingDevice(h);
    const env = h.f.kit.env as unknown as { DEVICE_BLANK_KEYING_ENABLED?: string };
    env.DEVICE_BLANK_KEYING_ENABLED = '0';
    try {
      const r = await create((await h.key(['nfc:keys'], {}, null)).headers, d.scanner.id);
      expect(r.status).toBe(409);
      expect(await codeOf(r)).toBe('TAG_DEVICE_CANNOT_KEY');
    } finally {
      delete env.DEVICE_BLANK_KEYING_ENABLED;
    }
  });
});
