import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const run = await pb.assistantRuns.start({
  target: { kind: 'template', id: '0193a1b2-7c00-7000-8000-0000000000b1' },
  message: 'Make the header darker and move the date under the venue',
});
console.log(run.runId);
