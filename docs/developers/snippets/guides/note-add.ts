import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const note = await pb.scans.notes.create('0193a1b2-7c00-7000-8000-0000000000c1', {
  body: 'Prefers the side entrance.',
  idempotencyKey: crypto.randomUUID(),
});
console.log(note.id, note.by);
