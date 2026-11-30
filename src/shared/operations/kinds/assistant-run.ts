import { defineOperationKind } from '../define.ts';

export const assistantRun = defineOperationKind({
  kind: 'assistant.run',
  audience: 'org',
  read: 'templates:author',
  write: 'templates:author',
  cancel: 'between-steps',
  retry: false,
  stepUp: false,
  stallMs: 10 * 60_000,
  title: 'Pass assistant',
  doneTitle: 'Assistant finished',
  failTitle: 'Assistant stopped',
  errors: {
    AI_RUN_FAILED: 'The assistant could not finish. No credits were used.',
    WORKFLOW_START: 'The assistant did not start. Try again.',
  },
  steps: [
    { key: 'reading', label: 'Read the request', active: 'Reading the request' },
    { key: 'choosing', label: 'Choose a starting point', active: 'Choosing a starting point' },
    { key: 'drafting', label: 'Draft the pass', active: 'Drafting the pass' },
    { key: 'checking', label: 'Check the draft', active: 'Checking the draft' },
    { key: 'making', label: 'Make the template', active: 'Making the template' },
    { key: 'ready', label: 'Ready', active: 'Finishing' },
  ],
});
