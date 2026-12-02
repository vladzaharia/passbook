import { SetupGuideSchema } from '../../../shared/contracts/connection-setup.ts';

/** Two sides of connecting Zapier: the key is made here, then pasted into the PassBook app there. */
export const zapierSetup = SetupGuideSchema.parse({
  direction: 'outbound',
  recipe: 'outbound',
  version: '2026-12-02',
  checkedAt: '2026-12-02',
  provider: {
    name: 'Zapier',
    consoleUrl: 'https://zapier.com/app/zaps',
    docs: [],
  },
  secret: {
    origin: 'passbook',
    allowPaste: false,
    prefix: 'pb_live_',
    minLength: 20,
    whereStep: 'key',
  },
  subscriptions: { perWebhook: 'many', topics: [] },
  steps: [
    {
      id: 'key',
      side: 'passbook',
      title: 'Copy the key',
      parts: [
        { t: 'text', text: 'Make the key on the connection. It is shown once.' },
        { t: 'field', label: 'Key', copy: 'secret' },
      ],
    },
    {
      id: 'app',
      side: 'provider',
      title: 'Add PassBook to a Zap',
      parts: [
        { t: 'path', items: ['Zaps', 'Create', 'Trigger', 'PassBook'] },
        { t: 'field', label: 'API key', value: 'Paste the key' },
      ],
    },
    {
      id: 'trigger',
      side: 'provider',
      title: 'Pick a trigger',
      parts: [{ t: 'field', label: 'Event', choose: true }],
    },
  ],
  test: {
    kind: 'real-event',
    text: 'Turn the Zap on. It runs on the next event.',
    command: null,
    issues: false,
  },
  troubleshooting: {
    refused: 'The key was refused. Reconnect to make a new one and paste it in Zapier.',
  },
});
