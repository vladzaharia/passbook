import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanningSessions.devices.switchType('0193a1b2-7c00-7000-8000-0000000000e1', '0193a1b2-7c00-7000-8000-0000000000e1', {
  type: 'operator',
  revision: 1795572000000,
});
console.log(result);
