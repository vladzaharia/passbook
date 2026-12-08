import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanningSessions.screenSettings({
  kind: 'scanner',
  level: 'org',
});
console.log(result);
