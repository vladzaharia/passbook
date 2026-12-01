import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.billing.overageCap.update('0193a1b2-7c00-7000-8000-0000000000a1', {
  capMinor: 33,
  alerts: false,
});
console.log(result);
