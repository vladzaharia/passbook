import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const { items } = await pb.scans.notes.list('0193a1b2-7c00-7000-8000-0000000000c1');
for (const note of items) console.log(note.at, note.by, note.body);
