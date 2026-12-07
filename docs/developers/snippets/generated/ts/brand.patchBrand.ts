import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.brand.update({
  accent: '#ffc400',
  passCodeDigitColor: '#112a4a',
  mark: 'full',
});
console.log(result);
