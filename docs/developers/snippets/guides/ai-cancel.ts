import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const run = await pb.assistantRuns.cancel(process.env.RUN_ID ?? '0193a1b2-7c00-7000-8000-0000000000e1');
console.log(run.status, run.credits.charged);
