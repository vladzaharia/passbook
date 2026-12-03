import type { ProvisionDraft } from './provision-draft.ts';

// The draft survives the round trip to Polaris ID for a step-up: an email, a name and choices, never a
// secret. It is read once on return and cleared on send, cancel and close.
const KEY = 'passbook:provision-user';

export function stashDraft(d: ProvisionDraft): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // Storage blocked: the wizard starts empty on return, as before.
  }
}

export function stashedDraft(): ProvisionDraft | undefined {
  try {
    const text = sessionStorage.getItem(KEY);
    return text ? (JSON.parse(text) as ProvisionDraft) : undefined;
  } catch {
    return undefined;
  }
}

export function clearStash(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
