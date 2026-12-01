import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.billing.changePlan('0193a1b2-7c00-7000-8000-0000000000a1', {
  plan: 'Day pass',
  interval: 'month',
  keepAddonIds: [
    '0193a1b2-7c00-7000-8000-4b9c8343121f',
  ],
});
console.log(result);
