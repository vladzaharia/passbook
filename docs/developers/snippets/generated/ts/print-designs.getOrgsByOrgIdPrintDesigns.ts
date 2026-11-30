import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.printDesigns.list('0193a1b2-7c00-7000-8000-0000000000a1', {
  kind: 'admission',
  size: 'a4',
});
console.log(result);
