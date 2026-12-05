import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.printJobs.create({
  ids: [
    '0193a1b2-7c00-7000-8000-7df1a6663d89',
  ],
  orgId: '0193a1b2-7c00-7000-8000-0000000000a1',
  face: 'front',
  oldKey: false,
});
console.log(result);
