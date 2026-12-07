import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const key = crypto.randomUUID().replace(/^(.{14})4/, '$17');

const answer = await pb.terminal.act(
  {
    idempotencyKey: key,
    input: { passId: '0193a1b2-7c00-7000-8000-0000000000c1', method: 'manual' },
    clientTs: Date.now(),
    actionId: 'auto',
    origin: { identifyId: '0193a1b2-7c00-7000-8000-0000000000e1' },
  },
  { headers: { 'x-passbook-device': 'sandbox' } },
);
console.log(answer.kind, answer.reason);
