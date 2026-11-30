import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.usage.retrieveDaily('0193a1b2-7c00-7000-8000-0000000000a1', {
  meter: 'passes_issued',
});
console.log(result);
