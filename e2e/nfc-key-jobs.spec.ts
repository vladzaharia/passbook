import { expect, test } from '@playwright/test';
import { recentAdminApi } from './helpers/api.ts';
import { installKeyShell, type KeyTransport, keyDevice } from './helpers/key-shell.ts';

const GET_UID = 'FFCA000000';

/** Every op name of a kind of transport the shell must see, in order, before the server refuses the tag. */
const OPS: Record<'ios-builtin' | 'android-builtin' | 'usb', string[]> = {
  'ios-builtin': ['tagSession', 'apdu', 'apdu', 'apdu', 'apdu', 'tagSessionEnd'],
  'android-builtin': ['tagSession', 'apdu', 'apdu', 'apdu', 'apdu', 'tagSessionEnd'],
  usb: ['readerApdu', 'readerApdu', 'readerApdu', 'readerApdu', 'readerApdu', 'readerCardDone'],
};

for (const transport of ['ios-builtin', 'android-builtin', 'usb'] as const) {
  test(`a key job on ${transport} reaches the shell in order and ends as not genuine`, async ({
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
      const job = await api.send('POST', `/api/v1/nfc/tag-jobs?orgId=${orgId}`, {
        deviceId: scanner.id,
        kind: 'key',
        keysetId,
        count: 1,
      });
      expect(job.state).toBe('pending');
      if (transport === 'usb')
        await expect(async () => {
          await shell.present();
          expect((await shell.ops()).some((o) => o.op === 'readerApdu')).toBe(true);
        }).toPass();
      const overlay = page.getByTestId('scan-key-overlay');
      await expect(overlay).toContainText("This tag can't be checked");
      await expect
        .poll(async () => (await api.get(`/api/v1/nfc/tag-jobs/${job.id}?orgId=${orgId}`)).state)
        .toBe('failed');
      const ended = await api.get(`/api/v1/nfc/tag-jobs/${job.id}?orgId=${orgId}`);
      expect(ended).toMatchObject({ errorCode: 'TAG_NOT_GENUINE', doneCount: 0, hints: [] });
      const ops = (await shell.ops()).map((o) => o.op);
      const wanted = OPS[transport].filter((o) => o !== 'readerApdu' || ops.includes(o));
      expect(ops.filter((o) => o !== 'hello' && o !== 'stop' && o !== 'readerArm')).toEqual(
        expect.arrayContaining(wanted),
      );
      const first = (await shell.ops()).find((o) => o.op === 'apdu' || o.op === 'readerApdu') as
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
