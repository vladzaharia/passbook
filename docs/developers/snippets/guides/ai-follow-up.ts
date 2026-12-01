import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

// threadId is on the run you read. A reply continues the same conversation.
const run = await pb.assistantRuns.start({
  target: { kind: 'new' },
  threadId: process.env.THREAD_ID ?? '0193a1b2-7c00-7000-8000-0000000000e1',
  message: 'Use a green accent instead',
});
console.log(run.runId);
