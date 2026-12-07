/**
 * The scanner's own test ids that outside lesson steps point at. The scanner is its own page, so
 * these are not `data-tour` ids; `check-tours` accepts them, and the open-a-door test checks each
 * one is still in the scanner's source.
 */
export const SCANNER_TARGETS = [
  'bar-nfc',
  'scan-value-input',
  'scan-sheet',
  'scan-result',
  'scan-verdict',
  'scan-action-done',
  'scan-action-letIn',
  'scan-action-undo',
  'stage-inputs',
  'stage-recent',
  'scan-count',
] as const;

/** Ids the open-a-door lesson names for work that has not landed: Call manager (#1349), the LiveCode pill (CF6). */
export const PENDING_SCANNER_TARGETS = ['call-manager', 'live-code-pill'] as const;
