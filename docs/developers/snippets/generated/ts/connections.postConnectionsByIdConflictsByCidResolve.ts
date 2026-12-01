import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.connections.conflicts.resolve('0193a1b2-7c00-7000-8000-0000000000e1', '0193a1b2-7c00-7000-8000-0000000000e1', {
  keep: 'platform',
});
console.log(result);
