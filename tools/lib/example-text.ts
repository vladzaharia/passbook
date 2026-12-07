// What the examples say in free text, by the family of operations a field sits in. Pure data and pickers.
// Every sentence belongs to one family and one field, so example-lint.ts can tell a sentence that is out of place:
// a broadcast message in a template issue, a refund reason on an Apple push. Codes live in example-fields.ts.
export const FAMILIES = [
  'scan',
  'passes',
  'templates',
  'rollouts',
  'imports',
  'connections',
  'webhooks',
  'messages',
  'org',
  'identities',
  'status',
] as const;
export type Family = (typeof FAMILIES)[number];

const TAG_FAMILY: Record<string, Family> = {
  scan: 'scan',
  scans: 'scan',
  scanners: 'scan',
  'scan-zones': 'scan',
  'scan-agreements': 'scan',
  'scan-events': 'scan',
  'scan-staff': 'scan',
  'scan-display': 'scan',
  'roll-calls': 'scan',
  'nfc-tags': 'scan',
  'nfc-keysets': 'scan',
  assistant: 'templates',
  passes: 'passes',
  holders: 'passes',
  delivery: 'passes',
  bundles: 'passes',
  me: 'passes',
  'join-links': 'passes',
  'wallet-providers': 'passes',
  apple: 'passes',
  templates: 'templates',
  'pass-imports': 'imports',
  connections: 'connections',
  connectors: 'connections',
  webhooks: 'webhooks',
  events: 'webhooks',
  broadcasts: 'messages',
  'message-rules': 'messages',
  sandbox: 'messages',
  identities: 'identities',
  'identity-runs': 'identities',
  'wallet-credentials': 'identities',
  'wallet-enrolments': 'identities',
  'wallet-identities': 'identities',
  'wallet-platform': 'identities',
  status: 'status',
};

/** The family of an operation: its tag's, except a template rollout, which is its own. */
export function familyOf(op: string): Family {
  const [tag = '', name = ''] = op.split('.');
  if (tag === 'templates' && /Rollout/.test(name)) return 'rollouts';
  return TAG_FAMILY[tag] ?? 'org';
}

/**
 * Sentences by family, then by `<field>` or `<entity>.<field>`: the field is the JSON key the sentence goes in, the
 * entity (a word of the path) narrows it when one family writes the same key on different things. A sentence appears
 * once in the whole table.
 */
export const SENTENCES: Record<Family, Record<string, readonly string[]>> = {
  scan: {
    // contracts/native-shell.ts: a crash's code, never prose.
    'report.detail': ['EXC_BAD_ACCESS SIGSEGV'],
    // scan/practice-kit.ts: why a practice scan was held back.
    'scan.reason': ['Pass was voided at the desk.'],
    // A responder's help detail: why the scan was held (the override summary's `reason`).
    'summary.reason': ['Already scanned today.'],
    'event.note': [
      'Doors open 30 minutes early for members.',
      'Youth league night: no outside shoes past the mat line.',
      'Bouldering cave closes at 21:00 for route setting.',
    ],
    'agreement.body': [
      'I understand the risks of climbing and agree to follow the gym rules.',
      'I confirm the details I gave are correct.',
    ],
    'visitor.note': [
      'Trial session with a coach',
      'Birthday party, 6 guests',
      'School group, teacher signs',
    ],
    body: [
      'Waiver signed on paper; scan it to the file.',
      'Asked for a harness fitting on the next visit.',
      'Paid for chalk at the desk; receipt given.',
    ],
    welcome: ['Welcome to Northwind'],
    figure: ['$12.00'],
    refusedLine: ['Please see the front desk'],
    'chip.text': ['Day pass'],
    'line.text': ['Balance after: 7 visits'],
    'row.text': ['Today'],
    'row.detail': ['Since 18:05'],
    // Setup checks name a copy key, not a sentence (shared/copy/scan-setup.ts).
  },
  passes: {
    'remove.message': ['Your day pass was replaced by a monthly membership.'],
    // me/routes-approvals.ts: what a Manager adds to "Not me".
    'approval.note': ['I was not at the door at that time.'],
    // passes/bulk-service.ts: the reason a ticket was left out of a print run.
    'skipped.reason': ['Paper is off for Quickstart ticket'],
    // modules/data-requests: a holder's own words on a request.
    note: ['I no longer use this venue.'],
  },
  templates: {
    // templates/package/images.ts: the warnings a package check writes.
    message: [
      'icon@2x.png derived from the @3x image.',
      'strip.png is not used by generic; left out of the pass.',
    ],
    note: ['Logo and colors match the brand guide.'],
    text: ['Make a day pass with a stamp for each visit.', 'Added the stamp card.'],
    'rollback.reason': ['The new logo is cropped on older iPhones.'],
    reason: ['The approved logo was withdrawn after review.'],
  },
  rollouts: {
    // templates/rollout.ts and the rebuild's recorded errors.
    reason: [
      'The pass changed. Retry.',
      'The card has 12 stamps; this version allows 10. Raise the maximum or redeem first.',
    ],
    text: ['31 Dec 2026', '31 Jan 2027', 'Day pass has a new design.'],
  },
  imports: {
    // passes/import-messages.ts: a row's first problem, and a warning a check writes.
    message: ['Email is not valid.', 'Name was edited in PassBook; the edit is kept.'],
  },
  connections: {
    // connectors/csv-url: what a test read.
    detail: ['3 rows. Columns: Booking ID, Name, Email, Plan, Valid until'],
    // connectors/webhook-push/recipes: a setup guide's step and test lines.
    text: [
      'Shopify signs every webhook made in admin with one secret for the store.',
      'Row menu, **Send test**. The sample may not be a real record, so no pass is issued.',
    ],
    // shared/copy/connection-warnings.ts
    'warning.text': ['Your provider is sending old events. Check its clock and retries.'],
  },
  webhooks: {
    // webhooks/setup-guide.ts: the receiving server's steps and test line.
    text: [
      'Use the raw bytes, not re-serialized JSON.',
      'Send a test from PassBook. Done after one 2xx.',
    ],
  },
  messages: {
    'broadcast.message': [
      'The gym closes at 18:00 on 24 December.',
      'The bouldering cave reopens on Saturday with new routes.',
    ],
    'rule.message': ['Your membership renews in 7 days.'],
    text: ['Your pass is ready. Friday Night Bouldering for Ada Example.'],
  },
  org: {
    'hold.reason': [
      'Chargeback dispute: keep records until the bank closes it.',
      'Insurance claim after a fall on 12 November.',
    ],
    note: ['Pilot pricing through March.', 'Two extra scanners for the league season.'],
    // The security notice an admin sends an org's admins.
    body: ['We contained the incident at 10:00. Rotate your API keys today.'],
    // print-designs: the baseline blocks a design ships in each region.
    text: [
      'Northwind Climbing',
      'Show this code at the desk.',
      'Keep this stub for re-entry.',
      'Valid for one visit.',
      'Cut along the line.',
      'Questions? Ask at the front desk.',
    ],
    // Pausing Polaris ID changes, and the ledger's reason for a call.
    reason: ['Unexpected role changes in Polaris ID.'],
    // shared/copy/pass-setup.ts: the setup checks.
    message: [
      "Apple passes sign with PassBook's shared ID.",
      'Annual price is not ten times the monthly price.',
      // print-designs fit: a save-time block issue (passkit/template/paper-block-issues.ts).
      'Terms did not fit and cannot be cut.',
    ],
    // An operation's current line and a waiting step's words (shared/operations/text.ts).
    'operation.text': ['Removing Test passes · 4 of 12'],
    'step.detail': ['Waiting for Apple'],
  },
  identities: {
    'hold.reason': ['Issuer account under review by Google.'],
    // modules/passes/identity-move*: a move row's reason and the operation's current line.
    'move.reason': ['A connection owns this pass.'],
    'move.text': ['Issuing replacements · 40 of 120'],
    'step.detail': ['Waiting for the connector'],
  },
  status: {
    note: [
      'Scans answer in 3 to 5 seconds. Investigating.',
      'Apple push was slow for 20 minutes. Back to normal.',
      'Fixed a slow query. Scans answer in under a second.',
    ],
    body: ['A fix is live. Watching scan times.', 'A fix is live. Watching scan times closely.'],
    detail: ['Sending as hello@example.com', 'Last run 2 minutes ago.'],
  },
};

/** Every sentence, to the family and field it was written for. */
export const SENTENCE_HOME: Map<string, { family: Family; field: string }> = new Map(
  FAMILIES.flatMap((family) =>
    Object.entries(SENTENCES[family]).flatMap(([slot, list]) =>
      list.map((text) => [text, { family, field: slot.split('.').pop() as string }] as const),
    ),
  ),
);

/** Fields whose prose must come from the table above. */
export const PROSE_KEYS =
  /^(reason|message|note|body|welcome|refusedLine|detail|text|errorDetail|figure)$/;

/**
 * A sentence for a free-text field, from the operation's family. The entity is the nearest path word that names a
 * slot; the pick is by the field's place, so a value is stable whatever is generated around it.
 */
export function sentenceFor(op: string, key: string, path: string): string | undefined {
  const pools = SENTENCES[familyOf(op)];
  const [tag = '', name = ''] = op.split('.');
  // Nearest first: the path's words, then the operation's (`postPassesByIdRemove` -> remove), then its tag's.
  const words = [
    ...path
      .split(/[.[\]]+/)
      .filter(Boolean)
      .reverse(),
    ...name
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(' ')
      .reverse(),
    ...tag.split('-').reverse(),
  ].map((w) => w.replace(/(?<=[a-z]{3})s$/, ''));
  const slots = Object.keys(pools).filter((s) => s.split('.').pop() === key);
  const slot =
    words.map((w) => slots.find((s) => s.startsWith(`${w}.`))).find(Boolean) ??
    slots.find((s) => s === key);
  const list = slot ? pools[slot] : undefined;
  if (!list?.length) return undefined;
  // The first of a kind is the world's own; later list items take the next ones, so a list is never one line twice.
  const at = Number(path.match(/\[(\d+)\](?!.*\[\d+\])/)?.[1] ?? 0);
  return list[at % list.length];
}
