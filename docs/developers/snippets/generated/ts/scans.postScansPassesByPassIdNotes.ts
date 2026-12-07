import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scans.notes.create('0193a1b2-7c00-7000-8000-0000000000c1', {
  body: 'Waiver signed on paper; scan it to the file.',
  idempotencyKey: '0193a1b2-7c00-7000-8000-0000000000aa',
});
console.log(result);
