/** Wizard words for Assign tag; the rest of the dialog's copy is `TAG_COPY.dialog`. */
export const ASSIGN_STEPS = [
  { id: 'org', title: 'Organization', heading: 'Pick the organization' },
  { id: 'tag', title: 'Tag', heading: 'Choose how to assign' },
  { id: 'tap', title: 'Tap', heading: 'Tap the tag' },
] as const;

export type AssignStepId = (typeof ASSIGN_STEPS)[number]['id'];

export const ASSIGN_HINTS = {
  org: 'Pick an organization.',
  scanner: 'Pick a scanner.',
  type: 'Enter the tag ID.',
  spare: 'Pick a spare tag.',
  waiting: 'Waiting for the tap.',
  another: 'Pick another scanner.',
  closed: 'Close and start over.',
  again: 'Send again.',
} as const;

export const ASSIGN_LABEL = 'Assign with';

export const FIELD_STEP: Partial<Record<string, AssignStepId>> = { id: 'tag' };

/** The three ways to assign, as rows. A typed ID is always a basic tag. */
export const ASSIGN_METHODS = {
  scanner: { label: 'Tap on a scanner', line: 'Staff hold the tag to it' },
  type: { label: 'Type the ID', tag: { text: 'Basic tag' } },
  spare: { label: 'Use a spare', line: 'A tag already in stock' },
} as const;

/** The Tap step's instructions. */
export const TAP_WORDS = {
  label: 'Tap the tag',
  open: 'Keep {scanner} open',
  openLine: 'The request opens on its own.',
  tap: 'Hold the tag to {scanner}',
  where: 'On {scanner}',
  sent: 'Sending to {scanner}',
  shown: 'Open on {scanner}',
  notOpened: 'Not opened on {scanner}',
  waiting: 'Waiting for a tap',
  later: 'After it opens',
} as const;

/** What the Done view says a tap does. */
export function doneNext(person: boolean, holder: string) {
  return [
    {
      title: person ? `It opens ${holder}'s passes` : 'It opens this pass',
      line: person ? 'A tap shows their passes.' : 'A tap shows the pass.',
    },
    { title: 'Report it if lost', line: "From the tag's sheet." },
  ];
}
