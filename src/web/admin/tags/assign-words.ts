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
  open: 'Open the scanner',
  tap: 'Tap the tag on the back',
  sent: 'Sending to {scanner}',
  shown: 'Open on {scanner}',
  waiting: 'Waiting for a tap',
  read: 'Tag {id} read',
  again: 'Send again',
} as const;
