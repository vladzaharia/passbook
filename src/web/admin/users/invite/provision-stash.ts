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

/** The stash only for the request it was made for: none on a page without one, and never another request's. */
export function stashedDraftFor(accessRequestId: string | undefined): ProvisionDraft | undefined {
  const saved = stashedDraft();
  return saved && saved.accessRequestId === accessRequestId ? saved : undefined;
}

export function clearStash(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing stored.
  }
}
