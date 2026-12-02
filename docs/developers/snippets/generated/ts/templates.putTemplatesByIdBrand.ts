import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.templates.brand.set('0193a1b2-7c00-7000-8000-0000000000b1', {
  brandId: '0193a1b2-7c00-7000-8000-000000000044',
});
console.log(result);
