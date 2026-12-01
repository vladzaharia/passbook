import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.billing.createEventPass('0193a1b2-7c00-7000-8000-0000000000a1', {
  size: 'M',
  templateIds: [
    '0193a1b2-7c00-7000-8000-0000000000b1',
  ],
  onSaleFrom: '2026-12-01',
  doorDays: [
    '2026-12-12',
    '2026-12-13',
  ],
  acceptedTotalMinor: 4900,
});
console.log(result);
