import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.printDesigns.downloadPreviewPdf('0193a1b2-7c00-7000-8000-0000000000a1', {
  design: 'daypass-bold',
  size: 'letter',
  faces: 'both',
  face: 'all',
  options: {
    tier: 'thin',
  },
});
console.log(result);
