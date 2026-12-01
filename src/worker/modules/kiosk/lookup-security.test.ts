import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let templateId: string;
let kiosk: Record<string, string>;
let kioskId: string;

const lookup = (body: unknown, headers = kiosk) => kit.post(headers, '/kiosk/lookup', body);
const byEmail = (value: string) => ({ kind: 'email', value });

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  const k = await kit.scanner({ deviceRole: 'kiosk', templateIds: [templateId] });
  kiosk = k.headers;
  kioskId = k.id;
});

async function setScanMisses(count: number) {
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    'INSERT OR REPLACE INTO counters (key, window_start, count) VALUES (?, ?, ?)',
    [
      `scan:miss:${JSON.stringify([kit.org.id, 'live', `s:${kioskId}`])}`,
      now - (now % 600_000),
      count,
    ],
  );
}

describe('shared miss cap', () => {
  it('answers a hit and a miss the same past the cap', async () => {
    await kit.scanPass(templateId, {}, { holderEmail: 'anna@example.com' });
    await setScanMisses(31);
    const hit = await lookup(byEmail('anna@example.com'));
    const miss = await lookup(byEmail('nobody@example.com'));
    expect(hit.status).toBe(429);
    expect(miss.status).toBe(429);
  });

  it('counts a find me miss on the scan counter', async () => {
    await setScanMisses(30);
    expect((await lookup(byEmail('nobody@example.com'))).status).toBe(200);
    expect((await lookup(byEmail('nobody@example.com'))).status).toBe(429);
  });
});
