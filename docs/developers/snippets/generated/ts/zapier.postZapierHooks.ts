import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.zapier.hooks.create({
  hookUrl: 'https://passbook.mobile/p/xK3v9QmT2Lw8Rp4sYb7NcQ',
  event: 'pass.issued',
  templateIds: [
    '0193a1b2-7c00-7000-8000-0000000000b1',
  ],
});
console.log(result);
