import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanAgreements.updateVersion('0193a1b2-7c00-7000-8000-0000000000e1', 1, {
  title: 'Day pass',
  body: 'I understand the risks of climbing and agree to follow the gym rules.',
  requiresReaccept: false,
});
console.log(result);
