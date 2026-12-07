import { describe, expect, it } from 'vitest';
import { loadMode, modeKey, saveMode } from '../machine/mode-store.ts';
import { createMemoryUnsureStore } from '../offline/unsure-store.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { wipeForType } from './wipe-type.ts';

function seeded() {
  const stores = {
    unsure: createMemoryUnsureStore(),
    queue: createMemoryKeyValue(),
    roster: createMemoryKeyValue(),
    meta: createMemoryKeyValue(),
  };
  return stores;
}

describe('wipeForType', () => {
  it('leaves nothing of the old type but the queue and device settings', async () => {
    const stores = seeded();
    await stores.roster.set('h1', { name: 'x' });
    await stores.meta.set('scope', { scannerId: 's' });
    await stores.queue.set('k1', { code: 'c' });
    localStorage.setItem('op.learned.staff-1', '["a"]');
    localStorage.setItem('op.learned.device', '["b"]');
    localStorage.setItem('passbook-admin-scope', 'org:1');
    localStorage.setItem('passbook-scan-sound', '1');
    localStorage.setItem('passbook.scan.device', 'label');

    await wipeForType('kiosk', stores, localStorage);

    expect(await stores.roster.all()).toEqual([]);
    expect(await stores.meta.all()).toEqual([]);
    expect(await stores.unsure.all()).toEqual([]);
    expect(await stores.queue.all()).toHaveLength(1);
    expect(Object.keys(localStorage).sort()).toEqual([
      'passbook-scan-sound',
      'passbook.scan.device',
    ]);
    localStorage.clear();
  });

  it('keeps the admin scope for a staff target', async () => {
    localStorage.setItem('passbook-admin-scope', 'org:1');
    localStorage.setItem('op.learned.s', '[]');
    await wipeForType('operator', seeded(), localStorage);
    expect(Object.keys(localStorage)).toEqual(['passbook-admin-scope']);
    localStorage.clear();
  });

  it('forgets the remembered Look up mode of every staff member', async () => {
    saveMode(modeKey('s1', 'a'), 'identify');
    saveMode(modeKey('s1', null), 'identify');
    await wipeForType('operator', seeded(), localStorage);
    expect(loadMode(modeKey('s1', 'a'))).toBeNull();
    expect(loadMode(modeKey('s1', null))).toBeNull();
  });
});
