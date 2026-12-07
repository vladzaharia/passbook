import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.orgs.notices.list('0193a1b2-7c00-7000-8000-0000000000a1');
for (const note of result.items) console.log(note.title, note.status, note.impact);
