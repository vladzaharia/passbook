import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const { versions } = await pb.assistant.retrieveTemplateHistory('0193a1b2-7c00-7000-8000-0000000000b1');
for (const v of versions) console.log(v.version, v.credits, v.prompt);
