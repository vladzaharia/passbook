import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanHosts.update('0193a1b2-7c00-7000-8000-0000000000e1', {
  displayName: 'Sam Rivera',
  email: 'ada@example.com',
  notify: false,
});
console.log(result);
