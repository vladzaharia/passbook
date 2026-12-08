import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.nfc.tags.retireMany({
  keyedBy: '0193a1b2-7c00-7000-8000-000000000031',
});
console.log(result);
