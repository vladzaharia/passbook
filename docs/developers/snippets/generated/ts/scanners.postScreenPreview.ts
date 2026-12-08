import { PassBook } from '@passbook/sdk';

const pb = new PassBook({ apiKey: process.env.PASSBOOK_KEY ?? '' });

const result = await pb.scanningSessions.screenPreview({
  scope: {
    setupId: '0193a1b2-7c00-7000-8000-3c4caefc22cb',
    orgId: '0193a1b2-7c00-7000-8000-0000000000a1',
    eventId: '0193a1b2-7c00-7000-8000-0000000000e1',
    timeZone: 'America/Los_Angeles',
  },
  kind: 'scanner',
  at: {
    level: 'org',
    sessionId: '0193a1b2-7c00-7000-8000-000000000091',
    deviceId: '0193a1b2-7c00-7000-8000-000000000012',
  },
  draft: {
    groups: {
      tier: null,
    },
  },
  sample: {
    state: 'ok',
  },
});
console.log(result);
