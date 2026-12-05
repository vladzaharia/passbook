import type { WizardStepDef } from '../../ui/wizard/wizard-types.ts';

/** Who makes the signing secret: it sets the order of the provider's steps. */
export type SecretOrigin = 'provider' | 'passbook';

export type PassbookStepId =
  | 'connector'
  | 'config'
  | 'objects'
  | 'mapping'
  | 'rules'
  | 'lifecycle'
  | 'review';
export type ProviderStepId = 'add' | 'secret' | 'test';
export type CreateStepId = PassbookStepId | ProviderStepId;

export const PASSBOOK_STEPS: readonly WizardStepDef<PassbookStepId>[] = [
  { id: 'connector', title: 'Source', heading: 'Pick the source' },
  { id: 'config', title: 'Connect', heading: 'Connect it' },
  { id: 'objects', title: 'Objects', heading: 'Pick what syncs' },
  { id: 'mapping', title: 'Mapping', heading: 'Map the fields' },
  { id: 'rules', title: 'Sync rules', heading: 'Set the rules' },
  { id: 'lifecycle', title: 'Issuing', heading: 'Set when passes issue' },
  { id: 'review', title: 'Review', heading: 'Check and create' },
];

/** Index of each step in the rail, so no code counts steps by hand. */
export const STEP = {
  source: 0,
  connect: 1,
  objects: 2,
  mapping: 3,
  rules: 4,
  issuing: 5,
  review: 6,
} as const;

/** The sender's own secret is pasted after the webhook exists there; ours is copied before it. */
export const providerOrder = (origin: SecretOrigin): ProviderStepId[] =>
  origin === 'provider' ? ['add', 'secret', 'test'] : ['secret', 'add', 'test'];

const CUSTOM = 'Your system';
const TITLE: Record<ProviderStepId, string> = {
  add: 'Add the webhook',
  secret: 'Secret',
  test: 'Test',
};

/** "In Shopify"; the custom sender is "In your system". */
export const providerGroup = (name: string) => (name === CUSTOM ? 'In your system' : `In ${name}`);

function providerHeading(id: ProviderStepId, provider: string, origin: SecretOrigin): string {
  if (id === 'add') return provider === CUSTOM ? 'Sign and send' : `Add it in ${provider}`;
  if (id === 'secret') return origin === 'provider' ? 'Paste the secret' : 'Copy the secret';
  return 'Send a test';
}

/** What the rail says under a done step; the draft decides each, so the caller passes them. */
export type StepSummaries = Partial<Record<CreateStepId, string | undefined>>;

/**
 * The provider phase's steps. `skip` shows them dashed on the create page, where they come next
 * and Review finishes; the setup page opens at the first one.
 */
export function providerSteps({
  provider,
  origin,
  summaries = {},
  later,
}: {
  provider: string;
  origin: SecretOrigin;
  summaries?: StepSummaries;
  /** On the create page: what the rail says in place of "Not needed". */
  later?: string;
}): WizardStepDef<CreateStepId>[] {
  return providerOrder(origin).map((id) => ({
    id,
    title: TITLE[id],
    heading: providerHeading(id, provider, origin),
    group: providerGroup(provider),
    summary: summaries[id],
    ...(later ? { skip: true, skipSummary: later } : {}),
  }));
}

/** The first phase: the draft's choices as summaries, `skip` for what the source does not use. */
export function passbookSteps(
  summaries: StepSummaries,
  skip: Partial<Record<PassbookStepId, boolean>> = {},
  group?: string,
): WizardStepDef<CreateStepId>[] {
  return PASSBOOK_STEPS.map((s) => ({
    ...s,
    summary: summaries[s.id],
    ...(group ? { group } : {}),
    ...(skip[s.id] ? { skip: true } : {}),
  }));
}
