import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanAgreements.create({
  kind: 'agreement',
  title: 'Day pass',
  minors: 'guardian',
});
console.log(result);
