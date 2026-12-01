import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

await pb.assistantThreads.delete(process.env.THREAD_ID ?? '0193a1b2-7c00-7000-8000-0000000000e1');
