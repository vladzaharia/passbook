/**
 * Who sent the last manager PIN: the staff id the tray or Desk dialog chose, or none for a manager code
 * (anonymous). The scan loop keeps only the outcome, so the Desk wrapper notes it here as it sends and
 * the practice bridge takes it when the PIN goes out. Never the digits.
 */
let sent: { by: string | undefined } | null = null;

export function noteApprover(staffId: string | undefined): void {
  sent = { by: staffId };
}

export function takeApprover(): { by: string | undefined } | null {
  const was = sent;
  sent = null;
  return was;
}
