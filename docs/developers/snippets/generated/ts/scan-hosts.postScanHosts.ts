import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanHosts.create({
  displayName: 'Sam Rivera',
  email: 'ada@example.com',
  notify: false,
});
console.log(result);
