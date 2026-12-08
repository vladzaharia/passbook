import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

for await (const row of pb.scans.list({ kind: 'identify', limit: 25 })) {
  console.log(row);
}
