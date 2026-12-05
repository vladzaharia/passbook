import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.nfc.tagJobs.create({
  deviceId: '0193a1b2-7c00-7000-8000-000000000012',
  kind: 'write',
  passId: '0193a1b2-7c00-7000-8000-0000000000c1',
  binding: 'pass',
  count: 12,
});
console.log(result);
