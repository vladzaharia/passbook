import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const status = await pb.assistant.retrieveStatus();
console.log(status.available, status.reason, status.credits.used, status.credits.limit);
