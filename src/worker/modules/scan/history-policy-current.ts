import type { ScanRole } from '../../../passkit/types.ts';
import { captureCredentialKeyEnv } from '../passes/credential-keyset.ts';
import { currentHistoryTitle, type HistoryManifest, type HistoryPolicy } from './history-policy.ts';
import { evaluatedHistoryPolicy } from './history-policy-evaluation.ts';
import { ROLE_RANK } from './rules.ts';

function parsed(raw: string | null): Record<string, unknown> | null {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export interface CurrentPassPolicyInput {
  orgId: string;
  passId: string;
  role: ScanRole | null;
  personalization: string | null;
  currentPinned: HistoryManifest | null;
  currentActive: HistoryManifest | null;
  /** The pass's current Wallet template: its inputs bound what a title may show. */
  currentWallet: HistoryManifest | null;
  privateValues: readonly string[] | null;
}

/**
 * The disclosure policy of a record that has no scan event (a lookup): the current pinned and
 * active manifests and the current Wallet, for the viewer's role. No event-time claim is made, so
 * there is no action, and the title is the one derived from the pass now.
 */
export async function currentPassPolicy(
  env: object,
  input: CurrentPassPolicyInput,
): Promise<{ policy: HistoryPolicy; title: string | null } | null> {
  const { currentPinned, currentActive, currentWallet, role } = input;
  const current = parsed(input.personalization);
  if (
    !currentPinned ||
    !currentActive ||
    !currentWallet ||
    !role ||
    !Object.hasOwn(ROLE_RANK, role) ||
    !current ||
    input.privateValues === null
  )
    return null;
  const title = currentHistoryTitle(currentPinned, input.personalization);
  const policy = await evaluatedHistoryPolicy({
    keys: captureCredentialKeyEnv(env),
    // No scan: nothing here names an event, so the signed-action path is never taken.
    scan: { id: '', orgId: input.orgId, passId: input.passId, actionId: null, actionKind: null },
    role,
    signedAction: null,
    currentPinned,
    currentActive,
    eventWallet: currentWallet,
    selected: 'current',
    currentTitle: title,
    titleCommitted: title !== null,
    currentScannerName: null,
    scannerNameCommitted: false,
    manifests: [currentPinned.manifest, currentActive.manifest],
    historical: current,
    current,
    privateValues: input.privateValues,
  });
  return policy ? { policy, title } : null;
}
