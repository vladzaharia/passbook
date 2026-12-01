import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { KIOSK_PRESETS } from './presets.ts';

const fx = scanningSessionsFixture();
beforeAll(() => fx.setup());
afterEach(() => vi.restoreAllMocks());

const preset = KIOSK_PRESETS[0];
const add = async () => {
  const headers = fx.fake.admin();
  const made = await fx.call(
    'POST',
    '/scanning-sessions',
    { orgId: fx.kit.org.id, name: `S${crypto.randomUUID().slice(0, 6)}`, timeZone: 'UTC' },
    headers,
  );
  const { id } = (await made.json()) as { id: string };
  return fx.call(
    'POST',
    `/scanning-sessions/${id}/devices`,
    {
      deviceRole: 'kiosk',
      name: `Door ${crypto.randomUUID().slice(0, 6)}`,
      kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id },
    },
    headers,
  );
};

describe('kiosk create backfill', () => {
  it('queues the Find me backfill for the org', async () => {
    const send = vi.spyOn(fx.kit.env.JOBS, 'send');
    const res = await add();
    expect(res.status, await res.clone().text()).toBe(201);
    expect(send).toHaveBeenCalledWith({
      kind: 'kiosk.lookup_backfill',
      orgId: fx.kit.org.id,
      after: '',
    });
  });

  it('still creates the kiosk when the queue is down', async () => {
    vi.spyOn(fx.kit.env.JOBS, 'send').mockRejectedValue(new Error('queue down'));
    const res = await add();
    expect(res.status, await res.clone().text()).toBe(201);
  });
});
