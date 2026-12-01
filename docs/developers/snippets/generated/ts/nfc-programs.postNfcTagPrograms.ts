import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.nfc.tagPrograms.start({
  uid: '0193a1b2-7c00-7000-8000-0000000000e1',
  version: 'Examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  sig: 'Examplexxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  auth1: 'Examplexxxxxxxxxxxxxxxxxxxxxxxxx',
  purpose: 'blank',
  idem: 'Examplex',
});
console.log(result);
