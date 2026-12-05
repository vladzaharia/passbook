export type AlertWorker = 'wallet' | 'polaris-binding' | 'apple-provisioner' | '*';

export interface AlertRule {
  /** Exact `code` field of the log line. */
  code: string;
  worker: AlertWorker;
  /** Events in the window before the first mail. Default 1. */
  threshold?: number;
  /** Dedupe window. Default 60. */
  windowMinutes?: number;
  /** The only line fields copied into a mail. Default none. */
  fields?: readonly string[];
  /** docs/runbooks/<file>.md */
  runbook?: string;
}

/** Log codes that reach a person. The alerts Worker mails these; `tools/check-log-codes.ts` keeps them in step with the code. */
export const ALERT_CODES: readonly AlertRule[] = [
  { code: 'BREAKGLASS_USED', worker: 'wallet' },
  { code: 'BREAKGLASS_FAILED', worker: 'wallet' },
  { code: 'AUTH_DENIED_CAP', worker: 'wallet' },
  { code: 'DENIED_AUDIT', worker: 'wallet', threshold: 5 },
  { code: 'IDP_SCIM_BREAKER', worker: 'wallet' },
  { code: 'IDP_RULES_SWEEP_FAILED', worker: 'wallet', threshold: 5, windowMinutes: 30 },
  { code: 'IDP_ADMINS_TRUNCATED', worker: 'wallet', windowMinutes: 1440 },
  { code: 'CRON_HOOK_FAILED', worker: 'wallet', fields: ['hook'] },
  { code: 'KEK_REWRAP_FAILED', worker: 'wallet' },
  { code: 'KEK_REWRAP_STATE_LOST', worker: 'wallet' },
  { code: 'IDENTITY_ROTATION_FAILED', worker: 'wallet', windowMinutes: 1440 },
  {
    code: 'WALLET_SAMSUNG_SERVED_UNCONFIRMED',
    worker: 'wallet',
    windowMinutes: 1440,
    fields: ['orgId', 'mode'],
  },
  {
    code: 'WALLET_CREDENTIAL_REVOKED_WITH_PINS',
    worker: 'wallet',
    windowMinutes: 1440,
    fields: ['orgId', 'count'],
  },
  { code: 'ALERT_TEST', worker: 'wallet', windowMinutes: 10 },
  { code: 'binding.unsafe_config', worker: 'polaris-binding' },
  { code: 'binding.drift', worker: 'polaris-binding' },
  { code: 'binding.drift_storm', worker: 'polaris-binding' },
  { code: 'binding.idp_auth', worker: 'polaris-binding' },
  { code: 'binding.budget_high', worker: 'polaris-binding', fields: ['bucket', 'day'] },
  { code: 'binding.breaker', worker: 'polaris-binding', fields: ['method'] },
  { code: 'binding.proof_ambiguous', worker: 'polaris-binding' },
  { code: 'binding.ledger_write_failed', worker: 'polaris-binding' },
  { code: 'provisioner.cert_revoked', worker: 'apple-provisioner' },
  { code: 'provisioner.budget_high', worker: 'apple-provisioner', fields: ['method', 'day'] },
  { code: 'provisioner.ledger_write_failed', worker: 'apple-provisioner' },
  {
    code: 'provisioner.revoke_frozen',
    worker: 'apple-provisioner',
    runbook: 'apple-provisioner-setup',
  },
  // Made by the alerts Worker from a producer's tail outcome, not from a log line.
  {
    code: 'TAIL_EXCEPTION',
    worker: '*',
    threshold: 10,
    fields: ['script', 'outcome', 'exception'],
  },
];
