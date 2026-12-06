/** How a scan's approval reads: the tapper, or "{Tapper} for {Name}, no PIN" when made for someone else. */
export function approvalLabel(
  approvedBy: string | null,
  approvedFor?: string | null,
): string | null {
  return approvedBy !== null && approvedFor
    ? `${approvedBy} for ${approvedFor}, no PIN`
    : approvedBy;
}
