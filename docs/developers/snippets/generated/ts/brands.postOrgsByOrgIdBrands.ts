import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.brands.create('0193a1b2-7c00-7000-8000-0000000000a1', {
  name: 'Northwind Kids',
  branding: {
    accent: '#ffc400',
    supportEmail: 'help@example.com',
  },
});
console.log(result);
