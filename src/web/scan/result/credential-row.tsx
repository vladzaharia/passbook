import type { ScanCredential } from '../../../shared/contracts/assurance.ts';
import { CredentialChips } from '../../ui/credential-chip.tsx';
import './credential-row.css';

/** What the server verified for this read, on staff cards only; the Customer screen never shows it. */
export function CredentialRow({
  credential,
  unverified = false,
}: {
  credential: ScanCredential | null | undefined;
  /** Saved offline: nobody checked the code yet. */
  unverified?: boolean;
}) {
  if (!credential) return null;
  return (
    <div className="scan-result-cred" data-testid="scan-result-cred">
      <CredentialChips credential={credential} unverified={unverified} />
    </div>
  );
}
