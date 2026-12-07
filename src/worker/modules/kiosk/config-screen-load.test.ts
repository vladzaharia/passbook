import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import type { ScanManifest } from '../../../passkit/types.ts';
import { ACCEPTED_PASS_CAP } from '../../../shared/contracts/scan-screen.ts';
import { createApp } from '../../app.ts';
import * as builder from '../passes/builder.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

const SCAN: ScanManifest = { actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }] };

let kit: ScanKit;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
});
afterEach(() => vi.restoreAllMocks());

describe('a screen-session load', () => {
  it('resolves at most one template per listed pass, the same on every load', async () => {
    const ids: string[] = [];
    for (let i = 0; i < ACCEPTED_PASS_CAP + 3; i++)
      ids.push(await kit.scanTemplate(`Pass ${i}`, SCAN));
    const k = await pairKiosk(kit, ids[0] ?? '', {}, { templateIds: ids });
    const spy = vi.spyOn(builder, 'resolveTemplate');
    const counts: number[] = [];
    for (let load = 0; load < 2; load++) {
      spy.mockClear();
      const res = await app.request(
        `${ORIGIN}/api/v1/scan/kiosk/config`,
        { headers: k.headers },
        kit.env,
        { waitUntil: () => undefined, passThroughOnException: () => undefined } as never,
      );
      expect(res.status).toBe(200);
      counts.push(spy.mock.calls.length);
    }
    expect(counts[0]).toBe(ACCEPTED_PASS_CAP);
    expect(counts[1]).toBe(counts[0]);
  });
});
