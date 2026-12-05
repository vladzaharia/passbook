import { useEffect, useRef } from 'react';

// The secret PassBook made at Create is shown once. It crosses from the wizard to the page that
// shows it in this tab's memory: never in the address, never in storage, and read once.
const held = new Map<string, string>();

export function holdSecret(connectionId: string, secret: string): void {
  held.set(connectionId, secret);
}

export const heldSecret = (connectionId: string): string | undefined => held.get(connectionId);

export function dropSecret(connectionId: string): void {
  held.delete(connectionId);
}

export function clearSecrets(): void {
  held.clear();
}

/** Holds nothing across an org switch: every held secret is dropped when the org changes. */
export function useClearSecretsOnOrgSwitch(orgId: string | undefined, onCleared: () => void): void {
  const last = useRef(orgId);
  useEffect(() => {
    if (last.current === orgId) return;
    last.current = orgId;
    clearSecrets();
    onCleared();
  });
}
