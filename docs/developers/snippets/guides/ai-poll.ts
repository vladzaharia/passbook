import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

// Keep the id from the start call. Read until the status leaves queued and running.
const run = await pb.assistantRuns.retrieve(process.env.RUN_ID ?? '0193a1b2-7c00-7000-8000-0000000000e1');
console.log(run.status, run.phase, run.credits.charged);
if (run.status === 'proposal') console.log(run.proposal?.kind, run.proposal?.baseVersion);
if (run.status === 'done') console.log(run.result?.templateId);
