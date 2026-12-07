import type { AcceptedCodeKind, PresentedCode } from '../contracts/accepted-codes.ts';

/** Console and scanner words for accepted codes. `{name}` marks a value; never a bare "Live". */
export const ACCEPTED_CODE_LABEL = {
  live: 'LiveCode',
  'secure-nfc': 'TrueTag',
  'basic-nfc': 'Basic tag',
  typed: 'QuadCode',
  print: 'PassPrint code',
} as const satisfies Record<AcceptedCodeKind, string>;

/** A read as a result card or Activity names it; `static` is the pass's scan code. */
export const PRESENTED_CODE_LABEL = {
  ...ACCEPTED_CODE_LABEL,
  static: 'Scan code',
} as const satisfies Record<PresentedCode, string>;

export const ACCEPTED_CODES_COPY = {
  title: 'Accepted codes',
  /** Plural box labels in the Console groups. */
  boxes: {
    live: 'LiveCode',
    'secure-nfc': 'TrueTag',
    'basic-nfc': 'Basic tag',
    typed: 'QuadCode',
    print: 'PassPrint codes',
  } satisfies Record<AcceptedCodeKind, string>,
  inherit: 'Use {parent}',
  pickOne: 'Pick at least one code.',
  effective: 'Effective: {kinds}',
  effectiveFrom: 'Effective: {kinds} (from {layer})',
  layer: {
    org: 'organization',
    template: 'template',
    pass: 'pass',
    event: 'event',
    scanner: 'scanner',
  },
  none: 'None',
  noLiveCodeUsesScanCode: 'Passes without LiveCode use their scan code',
  printingOff: 'Printing is off',
  tagsOff: 'Tags are off',
  /** The org default adds a kind: a Polaris ID step-up. */
  stepUp: 'Accepting more codes needs Polaris ID.',
} as const;

/** Refusal sub-lines by kind; `copy/scan.ts` carries the `code_not_accepted` line itself. */
export const ACCEPTED_CODES_REFUSAL = {
  codeNotAccepted: {
    headline: 'Code not accepted',
    sub: '{kind} not accepted here. Ask for another code.',
    /** The read's kind is unknown: no marker to fill. */
    subNoKind: 'This code is not accepted here. Ask for another code.',
  },
  /** A door that takes some tags but not this one (a Basic-only door shown a TrueTag). */
  tagNotTaken: "This door doesn't take this tag.",
  tagNotAccepted: { basic: 'Basic tags not accepted here.', any: 'Tags not accepted here.' },
  codeExpired: 'Ask them to reopen the pass.',
  rollingStatic: 'Ask for the LiveCode.',
  /** Lobby is unattended: one guest line for every set refusal, no identity. */
  lobby: "This code isn't accepted here. Ask at the desk.",
} as const;
