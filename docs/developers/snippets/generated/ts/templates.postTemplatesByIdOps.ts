import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.templates.applyOps('0193a1b2-7c00-7000-8000-0000000000b1', {
  baseVersion: '3',
  ops: [
    {
      tier: null,
    },
  ],
});
console.log(result);
