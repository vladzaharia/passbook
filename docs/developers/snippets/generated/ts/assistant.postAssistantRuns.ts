import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.assistantRuns.start({
  orgId: '0193a1b2-7c00-7000-8000-0000000000a1',
  target: {
    kind: 'new',
  },
  threadId: '0193a1b2-7c00-7000-8000-f33abac5eeb6',
  message: 'icon@2x.png derived from the @3x image.',
  imageAssetIds: [
    '0193a1b2-7c00-7000-8000-12073ac03eac',
  ],
});
console.log(result);
