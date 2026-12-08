import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.orgs.sso.exemptions.create('0193a1b2-7c00-7000-8000-0000000000a1', {
  userId: '0193a1b2-7c00-7000-8000-000000000011',
});
console.log(result);
