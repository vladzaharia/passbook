import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.dataRequests.decline('0193a1b2-7c00-7000-8000-0000000000e1', {
  reason: 'legal_obligation',
  message: 'Apple passes sign with PassBook\'s shared ID.',
});
console.log(result);
