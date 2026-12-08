import { expect, test } from '@playwright/test';
import { recentAdminApi } from './helpers/api.ts';
import { installKeyShell, type KeyTransport, keyDevice } from './helpers/key-shell.ts';

const GET_UID = 'FFCA000000';
/** The bridge ops of the frozen contracts; hello, start and stop belong to the scan loop. */
const BRIDGE = new Set([
  'tagSession',
  'tagSessionHold',
  'tagSessionEnd',
  'apdu',
  'readerApdu',
  'readerCardDone',
]);

/** Every op name of a kind of transport the shell must see, in order, before the server refuses the tag. */
const OPS: Record<'ios-builtin' | 'android-builtin' | 'usb', string[]> = {
  'ios-builtin': ['tagSession', 'apdu', 'apdu', 'apdu', 'apdu', 'tagSessionEnd'],
  'android-builtin': ['tagSession', 'apdu', 'apdu', 'apdu', 'apdu', 'tagSessionEnd'],
  usb: ['readerApdu', 'readerApdu', 'readerApdu', 'readerApdu', 'readerApdu', 'readerCardDone'],
};

for (const transport of ['ios-builtin', 'android-builtin', 'usb'] as const) {
  test(`a key job on ${transport} reaches the shell in order and is refused as not genuine`, async ({
    page,
  }) => {
    const api = await recentAdminApi();
    try {
      const shell = await installKeyShell(page, transport);
      const { orgId, scanner, keysetId } = await keyDevice(api, page);
      await page.getByTestId('scan-start').click();
      await expect
        .poll(async () =>
          (await api.get(`/api/v1/nfc/tag-devices?orgId=${orgId}&kind=key`)).items.some(
            (d: { id: string; unavailable: string | null }) =>
              d.id === scanner.id && d.unavailable === null,
          ),
        )
        .toBe(true);
      const keyings = page.waitForResponse(/tag-jobs\/[^/]+\/keyings/);
      const job = await api.send('POST', `/api/v1/nfc/tag-jobs?orgId=${orgId}`, {
        deviceId: scanner.id,
        kind: 'key',
        keysetId,
        count: 1,
      });
      expect(job.state).toBe('pending');
      const overlay = page.getByTestId('scan-key-overlay');
      if (transport === 'usb') {
        // The overlay shows on claim, possibly before the bridge waits for a card, so one present can be
        // lost: present again until the keyings response has settled.
        let settled = false;
        void keyings.then(
          () => {
            settled = true;
          },
          () => {
            settled = true;
          },
        );
        await expect(async () => {
          await shell.present();
          expect(settled).toBe(true);
        }).toPass();
      }
      await expect(overlay).toContainText("This tag can't be checked");
      const refused = await keyings;
      expect(refused.status()).toBe(422);
      expect(await refused.json()).toMatchObject({ code: 'TAG_NOT_GENUINE' });
      const sent = await shell.ops();
      const ops = sent.map((o) => o.op).filter((o) => BRIDGE.has(o));
      expect(ops).toEqual(OPS[transport]);
      expect(shell.violations()).toEqual([]);
      const first = sent.find((o) => o.op === 'apdu' || o.op === 'readerApdu') as
        | { apdus: string[] }
        | undefined;
      expect(first?.apdus).toEqual([transport === 'usb' ? GET_UID : '9060000000']);
    } finally {
      await api.dispose();
    }
  });
}

test('a BLE reader never keys: the device is not offered and the server refuses the job', async ({
  page,
}) => {
  const api = await recentAdminApi();
  try {
    const transport: KeyTransport = 'ble';
    await installKeyShell(page, transport);
    const { orgId, scanner, keysetId } = await keyDevice(api, page);
    await page.getByTestId('scan-start').click();
    // The device reports its sources; none of them keys.
    await expect
      .poll(async () => {
        const all = await api.get(`/api/v1/nfc/tag-devices?orgId=${orgId}&kind=key`);
        return all.items.find((d: { id: string }) => d.id === scanner.id)?.unavailable;
      })
      .toBe('no_write');
    await expect(
      api.send('POST', `/api/v1/nfc/tag-jobs?orgId=${orgId}`, {
        deviceId: scanner.id,
        kind: 'key',
        keysetId,
        count: 1,
      }),
    ).rejects.toThrow(/-> 409 .*TAG_DEVICE_CANNOT_KEY/);
  } finally {
    await api.dispose();
  }
});
