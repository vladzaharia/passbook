import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.dataRequests.extend('0193a1b2-7c00-7000-8000-0000000000e1', {
  message: 'Apple passes sign with PassBook\'s shared ID.',
  days: 18,
});
console.log(result);
