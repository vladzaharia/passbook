import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanningSessions.devices.bulkSetType('0193a1b2-7c00-7000-8000-0000000000e1', {
  deviceIds: [
    '0193a1b2-7c00-7000-8000-000000000012',
  ],
  type: 'operator',
});
console.log(result);
