import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.assistantRuns.uploadImage({
  data: 'Example',
});
console.log(result);
