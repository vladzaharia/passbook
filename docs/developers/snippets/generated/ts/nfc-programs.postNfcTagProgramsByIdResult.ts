import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.nfc.tagPrograms.finish('0193a1b2-7c00-7000-8000-0000000000e1', {
  responses: [
    'Example',
  ],
  readback: {
    tech: 'a',
    source: 'native',
  },
});
console.log(result);
