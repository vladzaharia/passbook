import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.billing.createEventPass('0193a1b2-7c00-7000-8000-0000000000a1', {
  size: 'S',
  templateIds: [
    '0193a1b2-7c00-7000-8000-0000000000b1',
  ],
  onSaleFrom: 'Example',
  doorDays: [
    'Example',
  ],
});
console.log(result);
