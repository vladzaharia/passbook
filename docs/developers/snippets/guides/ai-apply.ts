import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const saved = await pb.assistantRuns.apply(process.env.RUN_ID ?? '0193a1b2-7c00-7000-8000-0000000000e1');
console.log(saved);
