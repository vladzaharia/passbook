import { beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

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
  const k = await pairKiosk(kit, templateId);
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

describe('reserved misses', () => {
  it('lets at most 3 of parallel misses through the lock', async () => {
    const views = await Promise.all(
      Array.from({ length: 8 }, async () => (await lookup(byEmail('nobody@example.com'))).json()),
    );
    const open = views.filter((v) => (v as { screen: string }).screen === 'see_desk');
    expect(open.length).toBeLessThanOrEqual(3);
    expect(views.filter((v) => (v as { screen: string }).screen === 'locked').length).toBe(
      8 - open.length,
    );
  });

  it('does not count a hit as a miss', async () => {
    await kit.scanPass(templateId, {}, { holderEmail: 'anna@example.com' });
    for (let i = 0; i < 5; i++)
      expect(
        ((await (await lookup(byEmail('anna@example.com'))).json()) as { screen: string }).screen,
      ).toBe('choose');
  });

  it('counts the 60 lookups over any 10 minutes, not per fixed window', async () => {
    await kit.scanPass(templateId, {}, { holderEmail: 'anna@example.com' });
    const now = kit.clock.now();
    kit.clock.advance(600_000 - (now % 600_000) - 2_000);
    for (let i = 0; i < 60; i++)
      expect((await lookup(byEmail('anna@example.com'))).status).toBe(200);
    kit.clock.advance(4_000);
    expect((await lookup(byEmail('anna@example.com'))).status).toBe(429);
  });
});
