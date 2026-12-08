import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.nfc.tagPrograms.complete('0193a1b2-7c00-7000-8000-0000000000e1', {
  responses: [
    'e1e1e1e1e1e1e1e1',
  ],
  readback: {
    uid: '04A3B2C1D5E680',
    uidRandom: false,
    tech: 'a',
    source: 'native',
  },
  bind: {
    passId: '0193a1b2-7c00-7000-8000-0000000000c1',
    scope: 'pass',
  },
  enrollmentId: '0193a1b2-7c00-7000-8000-3e21df22d87d',
  jobId: '0193a1b2-7c00-7000-8000-000000000063',
});
console.log(result);
